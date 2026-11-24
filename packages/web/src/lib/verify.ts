import { createPublicClient, decodeFunctionResult, encodeFunctionData, http, parseAbi, toHex, type Address, type Hex, type PublicClient } from "viem";
import { graderAbi } from "./abi.ts";
import { courseAbi, GRADER, LESSON_BOOK, MULTICALL3, SILLU_CIRCUITS, XLAYER_CHAIN_ID } from "./course.ts";
import { parseNetlist } from "./netlist.ts";
import { Simulator, type SimSource } from "./sim.ts";
import { RPC_URLS } from "./site.ts";

const runAbi = parseAbi([
  "function eval(uint256 circuitId, bytes inputs) view returns (bytes outputs)",
  "function step(uint256 circuitId, bytes state, bytes inputs) view returns (bytes newState, bytes outputs)",
]);

const batchAbi = parseAbi([
  "struct Call3 { address target; bool allowFailure; bytes callData; }",
  "struct Result { bool success; bytes returnData; }",
  "function aggregate3(Call3[] calls) view returns (Result[] returnData)",
]);

/** The Grader's number for a chip that passed. */
const PASSED = 3;

/**
 * The most beats asked of X Layer in one call. A public endpoint refuses a read that would burn too
 * much gas: 64 beats of the largest chip go through on both, 256 do not.
 */
export const MAX_BEATS = 64;

/** One X Layer endpoint, asked on its own, so that the answers of two can be held side by side. */
export interface ChainNode {
  host: string;
  client: PublicClient;
}

let shared: ChainNode[] | undefined;

/** Every endpoint the site knows, each as its own client with no fallback to another. */
export function chainNodes(): ChainNode[] {
  shared ??= RPC_URLS.map((url) => ({ host: new URL(url).host, client: createPublicClient({ transport: http(url, { timeout: 15_000, retryCount: 2, retryDelay: 400 }) }) }));
  return shared;
}

/** A chip a wallet passed a lesson with, and what is needed to draw it and run it again. */
export interface ProvenChip {
  lessonId: number;
  name: string;
  /** True when the lesson has since been replaced by a newer edition. The pass stands. */
  retired: boolean;
  circuitId: number;
  gates: number;
  /** Runs the Grader checked when it passed the chip. */
  testsRun: number;
  /** The block whose hash picked those runs, zero when every run was checked. */
  seedBlock: bigint;
  /** An earlier chip of the same lesson with the same design, zero when this was the first. */
  sameDesignAs: number;
  nIn: number;
  nOut: number;
  nState: number;
  /** Runs in the lesson's stored tests, and rows in each run. */
  runs: number;
  beats: number;
  netlist: Hex;
  /** Every chip reused inside this one, at any depth. */
  inside: number[];
}

export interface Portfolio {
  address: Address;
  chips: ProvenChip[];
  /** The netlists of those chips and of everything inside them. */
  sources: SimSource[];
  /** Reused chips that are not passed chips of this same wallet. The Grader refuses such a chip. */
  foreign: number[];
  ms: number;
}

/**
 * Reads what a wallet has passed, from one endpoint, with no wallet and no sign-in: free reads only.
 * @throws when the endpoint is not X Layer or does not answer.
 */
export async function loadPortfolio(node: ChainNode, address: Address): Promise<Portfolio> {
  const from = performance.now();
  const { client } = node;
  const [chainId, passes] = await Promise.all([client.getChainId(), client.readContract({ address: GRADER, abi: graderAbi, functionName: "passesOf", args: [address] })]);
  if (chainId !== XLAYER_CHAIN_ID) throw new Error("not X Layer mainnet");
  if (passes.length === 0) return { address, chips: [], sources: [], foreign: [], ms: performance.now() - from };

  const book = { address: LESSON_BOOK, abi: courseAbi } as const;
  const circuits = { address: SILLU_CIRCUITS, abi: courseAbi } as const;
  const read = await client.multicall({
    multicallAddress: MULTICALL3,
    allowFailure: false,
    contracts: passes.flatMap((p) => [
      { ...book, functionName: "lesson", args: [p.lessonId] } as const,
      { ...book, functionName: "nameOf", args: [p.lessonId] } as const,
      { ...circuits, functionName: "netlist", args: [p.circuitId] } as const,
      { ...circuits, functionName: "circuitInfo", args: [p.circuitId] } as const,
    ]),
  });

  const loaded = new Map<number, SimSource>();
  const chips = passes.map((p, i): ProvenChip => {
    const spec = read[4 * i] as Record<string, number | boolean>;
    const [nIn, nOut, nState] = read[4 * i + 3] as readonly [number, number, number, number];
    const netlist = read[4 * i + 2] as Hex;
    const circuitId = Number(p.circuitId);
    loaded.set(circuitId, { id: circuitId, nIn, nOut, netlist });
    return {
      lessonId: Number(p.lessonId),
      name: read[4 * i + 1] as string,
      retired: spec.retired as boolean,
      circuitId,
      gates: p.gates,
      testsRun: p.testsRun,
      seedBlock: p.seedBlock,
      sameDesignAs: Number(p.sameDesignAs),
      nIn,
      nOut,
      nState,
      runs: spec.runs as number,
      beats: spec.beats as number,
      netlist,
      inside: [],
    };
  });

  const reusedBy = (source: SimSource) => parseNetlist(source.netlist, source.nIn).records.flatMap((r) => (r.kind === "ref" ? [r.chipId] : []));
  // A learner's chips reuse their own earlier chips, which the first read already holds. The loop is
  // for anything else a netlist may name, and ends when a round finds nothing new.
  for (let round = 0; round < 6; round++) {
    const wanted = [...new Set([...loaded.values()].flatMap(reusedBy))].filter((id) => !loaded.has(id));
    if (wanted.length === 0) break;
    const more = await client.multicall({
      multicallAddress: MULTICALL3,
      allowFailure: false,
      contracts: wanted.flatMap((id) => [{ ...circuits, functionName: "netlist", args: [BigInt(id)] } as const, { ...circuits, functionName: "circuitInfo", args: [BigInt(id)] } as const]),
    });
    wanted.forEach((id, i) => {
      const [nIn, nOut] = more[2 * i + 1] as readonly [number, number, number, number];
      loaded.set(id, { id, nIn, nOut, netlist: more[2 * i] as Hex });
    });
  }

  const insideOf = (id: number, seen: Set<number>): Set<number> => {
    const source = loaded.get(id);
    if (source === undefined) return seen;
    for (const sub of reusedBy(source)) {
      if (seen.has(sub)) continue;
      seen.add(sub);
      insideOf(sub, seen);
    }
    return seen;
  };
  for (const chip of chips) chip.inside = [...insideOf(chip.circuitId, new Set())];

  // A chip listed by passesOf is this wallet's own passed chip. Anything else found inside one is
  // looked up, so "every part is this wallet's own" is read from the chain and not assumed.
  const own = new Set(chips.map((c) => c.circuitId));
  const others = [...new Set(chips.flatMap((c) => c.inside))].filter((id) => !own.has(id));
  let foreign: number[] = [];
  if (others.length > 0) {
    const makers = await client.multicall({
      multicallAddress: MULTICALL3,
      allowFailure: false,
      contracts: others.map((id) => ({ address: GRADER, abi: graderAbi, functionName: "chip", args: [BigInt(id)] }) as const),
    });
    foreign = others.filter((_, i) => makers[i]!.status !== PASSED || makers[i]!.learner.toLowerCase() !== address.toLowerCase());
  }

  return { address, chips, sources: [...loaded.values()], foreign, ms: performance.now() - from };
}

const rowsCache = new Map<number, Promise<Uint8Array>>();
const bytesOf = (hex: Hex): Uint8Array => Uint8Array.from({ length: (hex.length - 2) / 2 }, (_, i) => Number.parseInt(hex.slice(2 + 2 * i, 4 + 2 * i), 16));

/** A lesson's stored tests: for each run and each beat, the input bytes then the bytes that must come out. */
export function loadTests(node: ChainNode, lessonId: number): Promise<Uint8Array> {
  let rows = rowsCache.get(lessonId);
  if (rows === undefined) {
    rows = node.client.readContract({ address: LESSON_BOOK, abi: courseAbi, functionName: "rowsOf", args: [BigInt(lessonId)] }).then(bytesOf);
    rows.catch(() => rowsCache.delete(lessonId));
    rowsCache.set(lessonId, rows);
  }
  return rows;
}

function pack(bits: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array((bits.length + 7) >> 3);
  for (let i = 0; i < bits.length; i++) if (bits[i]) out[i >> 3] = out[i >> 3]! | (1 << (i & 7));
  return out;
}

const unpack = (hex: Hex, count: number): number[] => {
  const bytes = bytesOf(hex);
  return Array.from({ length: count }, (_, i) => ((bytes[i >> 3] ?? 0) >> (i & 7)) & 1);
};

function fromBrowser(below: number): number {
  const word = new Uint32Array(1);
  crypto.getRandomValues(word);
  return Math.floor((word[0]! / 4294967296) * below);
}

export interface Sample {
  /** Which of the lesson's stored runs to check, in order. */
  runs: number[];
  /** False when that is every run the lesson stores. */
  sampled: boolean;
}

/**
 * Which stored runs to ask X Layer for: all of them when they fit in one call, else as many as fit,
 * picked afresh by the checker's own browser. Nobody can know in advance which ones are asked.
 */
export function pickRuns(chip: ProvenChip, random: (below: number) => number = fromBrowser): Sample {
  const fit = Math.max(1, Math.floor(MAX_BEATS / chip.beats));
  if (chip.runs <= fit) return { runs: Array.from({ length: chip.runs }, (_, i) => i), sampled: false };
  const picked = new Set<number>();
  while (picked.size < fit) picked.add(random(chip.runs));
  return { runs: [...picked].sort((a, b) => a - b), sampled: true };
}

export interface Recheck {
  host: string;
  /** Runs asked for, and how many came back right on every beat. */
  runs: number;
  right: number;
  /** Times X Layer ran the chip to answer. */
  beats: number;
  ms: number;
}

/**
 * Has one X Layer endpoint run a chip on stored tests of its lesson, now, in a single free call, and
 * holds every answer against the answer the lesson stores.
 *
 * A chip without memory is run once per test. A chip with memory is run beat by beat from a cleared
 * memory: the memory going into each beat is worked out here, and a beat counts only if X Layer
 * returns both the stored answer and the very memory the next beat was given. So the beats asked
 * side by side prove the same thing as asking them one after another.
 */
export async function recheck(node: ChainNode, chip: ProvenChip, rows: Uint8Array, runs: number[], sources: SimSource[]): Promise<Recheck> {
  const inBytes = (chip.nIn + 7) >> 3;
  const rowBytes = inBytes + ((chip.nOut + 7) >> 3);
  if (rows.length !== rowBytes * chip.runs * chip.beats) throw new Error(`lesson ${chip.lessonId}: the stored tests do not fit the chip's pins`);
  const sim = chip.nState === 0 ? null : new Simulator(sources);
  const id = BigInt(chip.circuitId);

  const asked: Array<{ run: number; wantOut: Hex; wantState: Hex | null }> = [];
  const calls: Hex[] = [];
  for (const run of runs) {
    let state = sim?.cleared(chip.circuitId);
    for (let beat = 0; beat < chip.beats; beat++) {
      const at = (run * chip.beats + beat) * rowBytes;
      const inputs = rows.subarray(at, at + inBytes);
      const wantOut = toHex(rows.subarray(at + inBytes, at + rowBytes));
      if (sim === null || state === undefined) {
        calls.push(encodeFunctionData({ abi: runAbi, functionName: "eval", args: [id, toHex(inputs)] }));
        asked.push({ run, wantOut, wantState: null });
      } else {
        calls.push(encodeFunctionData({ abi: runAbi, functionName: "step", args: [id, toHex(pack(state)), toHex(inputs)] }));
        state = sim.step(chip.circuitId, state, unpack(toHex(inputs), chip.nIn)).state;
        asked.push({ run, wantOut, wantState: toHex(pack(state)) });
      }
    }
  }

  // One read of Multicall3, sent by hand: if the endpoint does not answer, this throws, and that is
  // never mistaken for a chip that answered wrong. A beat X Layer refuses to run comes back inside
  // the answer as a failure, and counts against the chip.
  const from = performance.now();
  const answers = await node.client.readContract({
    address: MULTICALL3,
    abi: batchAbi,
    functionName: "aggregate3",
    args: [calls.map((callData) => ({ target: SILLU_CIRCUITS, allowFailure: true, callData }))],
  });
  const ms = performance.now() - from;
  if (answers.length !== asked.length) throw new Error("the endpoint answered a different number of beats than were asked");

  const wrong = new Set<number>();
  answers.forEach((answer, i) => {
    const want = asked[i]!;
    let ok = false;
    if (answer.success) {
      if (want.wantState === null) {
        ok = decodeFunctionResult({ abi: runAbi, functionName: "eval", data: answer.returnData }) === want.wantOut;
      } else {
        const [state, outputs] = decodeFunctionResult({ abi: runAbi, functionName: "step", data: answer.returnData });
        ok = outputs === want.wantOut && state === want.wantState;
      }
    }
    if (!ok) wrong.add(want.run);
  });
  return { host: node.host, runs: runs.length, right: runs.length - wrong.size, beats: calls.length, ms };
}

export interface LiveAnswer {
  host: string;
  outputs: number[];
  /** The memory X Layer handed back, to give to the next beat. Empty for a chip without memory. */
  state: Hex;
  ms: number;
}

/** A cleared memory for a chip, as X Layer takes it. */
export const clearedState = (chip: ProvenChip): Hex => toHex(new Uint8Array((chip.nState + 7) >> 3));

/** One beat of a chip on X Layer, with the switches as given: a free read. */
export async function runLive(node: ChainNode, chip: ProvenChip, state: Hex, inputs: number[]): Promise<LiveAnswer> {
  const from = performance.now();
  const circuits = { address: SILLU_CIRCUITS, abi: runAbi } as const;
  const id = BigInt(chip.circuitId);
  const sent = toHex(pack(inputs));
  if (chip.nState === 0) {
    const outputs = await node.client.readContract({ ...circuits, functionName: "eval", args: [id, sent] });
    return { host: node.host, outputs: unpack(outputs, chip.nOut), state: "0x", ms: performance.now() - from };
  }
  const [next, outputs] = await node.client.readContract({ ...circuits, functionName: "step", args: [id, state, sent] });
  return { host: node.host, outputs: unpack(outputs, chip.nOut), state: next, ms: performance.now() - from };
}
