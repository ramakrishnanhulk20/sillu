// Checks the functions the lesson screen uses to make a chip (src/lib/tapeout.ts) against the real
// Fab, Grader and Credential on a private fork of X Layer, and the real relay Worker beside it.
// Start the fork first with `npm run fork`, then run: npm run check:tapeout
//
// A fresh learner takes the whole course with the reference designs, rebuilt so that every reused
// chip is one this learner made: the free lessons through the relay, the rest paid from the wallet,
// and the lessons graded after the tape-out finished by the same calls the page sends. Then the
// refusals: a lesson before its prerequisite, an empty wallet, a wrong chip, a lesson already passed.
//
// Options: --account N (which of the fork's accounts, default 1), --to N (stop after lesson N),
// --paid (never use the free path).
// Not covered: a real wallet's prompts, Privy's own tokens (a stand-in key signs them here), and
// X Layer's sequencer (anvil mines at once).
import data from "../src/data/chips.json" with { type: "json" };
import { formatEther, hashTypedData, recoverTypedDataAddress, type Address, type Hex, type PublicClient } from "viem";

const FORK = "http://127.0.0.1:8547";
const RELAY = "http://127.0.0.1:8787";
const TOKENS = "http://127.0.0.1:8788/tokens";
const SITE = "http://localhost:3101";
process.env.NEXT_PUBLIC_RPC_URL = FORK;

// The relay answers only pages it knows. A browser names its page by itself; a script has to say it.
const plainFetch = globalThis.fetch;
globalThis.fetch = (input, init) =>
  String(input).startsWith(RELAY) ? plainFetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), origin: SITE } }) : plainFetch(input, init);

const { chainClient, loadCourse, FAB } = await import("../src/lib/course.ts");
const { compile, fromNetlist } = await import("../src/lib/design.ts");
const { forkTokens, nodeAccounts, nodeProvider } = await import("../src/lib/fork.ts");
const { fabAbi } = await import("../src/lib/abi.ts");
const { DESIGN_DOMAIN, DESIGN_TYPES, Problem, canonicalSignature, finishGrading, readAccess, readChip, readCredential, tapeOutFree, tapeOutPaid } = await import("../src/lib/tapeout.ts");
const { loadOwnChips, weigh } = await import("../src/lib/own-chips.ts");
const { graderAbi } = await import("../src/lib/abi.ts");
const { GRADER } = await import("../src/lib/course.ts");

const arg = (name: string, otherwise: number) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? otherwise : Number(process.argv[at + 1]);
};
const paidOnly = process.argv.includes("--paid");

let failed = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};

const provider = nodeProvider(FORK);
const node = (await provider.request({ method: "web3_clientVersion" } as never)) as string;
const chainId = (await provider.request({ method: "eth_chainId" })) as string;
if (!node.toLowerCase().startsWith("anvil") || chainId !== "0xc4") throw new Error("port 8547 is not an anvil fork of X Layer; nothing was sent");

const client = chainClient() as PublicClient;
const accounts = await nodeAccounts(FORK);
const learner = accounts[arg("--account", 1)]!;
const course = await loadCourse(client);
const last = arg("--to", course.length);
console.log(`learner ${learner}, ${course.length} lessons, taking 1 to ${last}`);

/** The reference design for a lesson, with every reused chip swapped for the learner's own. */
function designFor(place: number, mine: Map<number, bigint>): Hex {
  const reference = data.chips.find((c) => c.lesson === place)!;
  const design = fromNetlist(reference.netlist, reference.nIn, reference.nOut);
  for (const part of design.nodes) {
    if (part.kind !== "ref") continue;
    const made = data.chips.find((c) => c.id === part.chipId)!;
    part.chipId = Number(mine.get(made.lesson));
  }
  const compiled = compile(design, data.processor);
  if (!compiled.ok) throw new Error(`lesson ${place}: the reference design did not compile`);
  return compiled.netlist;
}

const code = async (work: Promise<unknown>): Promise<string> => work.then(() => "no problem", (e: unknown) => (e instanceof Problem ? e.code : `not a Problem: ${String(e)}`));
const nonceOf = (who: Address) => client.getTransactionCount({ address: who });

// A signature is sent in the one form the Fab accepts, whatever form the wallet gave it in.
{
  const message = { learner, lessonId: 1n, netlistHash: `0x${"11".repeat(32)}` as Hex, nIn: 1, nOut: 1, nonce: 0n, deadline: 2n ** 40n };
  const typed = { domain: DESIGN_DOMAIN, types: DESIGN_TYPES, primaryType: "Design", message } as const;
  const signed = (await provider.request({ method: "eth_signTypedData_v4", params: [learner, JSON.stringify({ ...typed, message: { ...message, lessonId: "1", nonce: "0", deadline: message.deadline.toString() } }, (_k, v) => (typeof v === "bigint" ? v.toString() : v))] } as never)) as Hex;
  const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const r = signed.slice(2, 66);
  const s = BigInt(`0x${signed.slice(66, 130)}`);
  const v = parseInt(signed.slice(130), 16);
  const twin = `0x${r}${(N - s).toString(16).padStart(64, "0")}${(v === 27 ? 28 : 27).toString(16)}` as Hex;
  const bare = `0x${r}${s.toString(16).padStart(64, "0")}${(v - 27).toString(16).padStart(2, "0")}` as Hex;
  const same = canonicalSignature(twin) === canonicalSignature(signed) && canonicalSignature(bare) === canonicalSignature(signed);
  const who = await recoverTypedDataAddress({ ...typed, signature: canonicalSignature(twin) });
  const onChain = await client.readContract({ address: FAB, abi: fabAbi, functionName: "designDigest", args: [message] });
  check(same && who.toLowerCase() === learner.toLowerCase(), "a signature with a high s, or a v of 0 or 1, is sent as the one form the Fab accepts and still names its signer");
  check(onChain === hashTypedData(typed), "the design the wallet signs is the digest the live Fab computes");
}

// Refused before anything is sent: a lesson whose prerequisite the learner has not passed.
{
  const stranger = accounts[7]!;
  const before = await nonceOf(stranger);
  const refused = await code(tapeOutPaid(client, provider, stranger, course[1]!, designFor(2, new Map())));
  check(refused === "needs-lesson" && (await nonceOf(stranger)) === before, `lesson 2 before lesson 1 is refused as "${refused}" and nothing is sent`);
}

// Refused before the wallet is asked: a wallet that cannot pay.
{
  const broke = accounts[8]!;
  await provider.request({ method: "anvil_setBalance", params: [broke, "0x0"] } as never);
  const refused = await code(tapeOutPaid(client, provider, broke, course[0]!, designFor(1, new Map())));
  check(refused === "low-balance" && (await nonceOf(broke)) === 0, `an empty wallet is refused as "${refused}" and nothing is sent`);
}

// A wrong chip costs its price, fails on chain, and earns nothing.
{
  const careless = accounts[9]!;
  const and = data.chips.find((c) => c.lesson === 2)!.netlist as Hex;
  const orLesson = course[2]!;
  const notGate = await tapeOutPaid(client, provider, careless, course[0]!, designFor(1, new Map()));
  const andGate = await tapeOutPaid(client, provider, careless, course[1]!, and);
  const wrong = await tapeOutPaid(client, provider, careless, orLesson, and);
  const chip = await readChip(client, wrong.circuitId);
  const credential = await readCredential(client, careless, orLesson.id);
  const access = await readAccess(client, orLesson, careless);
  check(chip.status === "failed" && credential === null && access.passedChip === 0n, `an AND gate sent to the OR lesson (chips ${notGate.circuitId}, ${andGate.circuitId}, ${wrong.circuitId}) is "${chip.status}" on chain, with no credential`);
}

const mine = new Map<number, bigint>();
const started = await client.getBalance({ address: learner });
// The relay lets one learner make three free chips a minute. A person spends longer than that on a
// lesson and this check does not, so when told to slow down it waits out the minute, once.
async function freeAtAPersonsPace(lesson: (typeof course)[number], netlist: Hex) {
  try {
    return await tapeOutFree(client, provider, learner, lesson, netlist, await forkTokens(TOKENS, learner), RELAY);
  } catch (err) {
    if (!(err instanceof Problem) || err.code !== "slow-down") throw err;
    console.log(`     lesson ${lesson.place}: the relay asked to slow down; waiting a minute, as a person would`);
    await new Promise((done) => setTimeout(done, 61_000));
    return await tapeOutFree(client, provider, learner, lesson, netlist, await forkTokens(TOKENS, learner), RELAY);
  }
}

for (const lesson of course.slice(0, last)) {
  const netlist = designFor(lesson.place, mine);
  const access = await readAccess(client, lesson, learner);
  if (access.passedChip !== 0n) {
    mine.set(lesson.place, access.passedChip);
    console.log(`     lesson ${lesson.place} ${lesson.name}: already passed with chip ${access.passedChip}`);
    continue;
  }
  check(access.missing === null && !access.paused, `lesson ${lesson.place}: nothing stands in the way (prerequisites passed, Fab open)`);
  const free = lesson.free && !paidOnly && access.freeOpen && access.freeTriesLeft > 0;
  const before = await client.getBalance({ address: learner });
  const taped = free ? await freeAtAPersonsPace(lesson, netlist) : await tapeOutPaid(client, provider, learner, lesson, netlist);
  const receipt = await client.getTransactionReceipt({ hash: taped.hash });
  let chip = await readChip(client, taped.circuitId);
  const afterTapeOut = chip.status;
  let rounds = 0;
  if (chip.status === "waiting" || chip.status === "running") {
    chip = await finishGrading(client, provider, learner, taped.circuitId, lesson.place === course.length, (_c, stage) => {
      if (stage === "confirm") rounds += 1;
    });
  }
  const credential = await readCredential(client, learner, lesson.id);
  const spent = before - (await client.getBalance({ address: learner }));
  const maker = await client.readContract({ address: FAB, abi: fabAbi, functionName: "makerOf", args: [taped.circuitId] });
  mine.set(lesson.place, taped.circuitId);
  // The page counts a design's gates and reuses before it lets a learner tape out. The Grader keeps
  // its own counts for every chip: the two must be the same numbers.
  const own = await loadOwnChips(client, learner, course);
  const record = await client.readContract({ address: GRADER, abi: graderAbi, functionName: "chip", args: [taped.circuitId] });
  const weight = weigh(netlist, lesson.nIn, own.sources);
  const listed = own.chips.find((c) => c.place === lesson.place);
  check(
    weight.gates === record.gates && weight.reuses === record.reuses && listed?.id === Number(taped.circuitId) && listed.netlist.toLowerCase() === netlist.toLowerCase(),
    `lesson ${lesson.place}: the page counts ${weight.gates} gates and ${weight.reuses} reused chips, the Grader recorded ${record.gates} and ${record.reuses}; the chip is listed among the learner's own with its netlist`,
  );
  check(
    chip.status === "passed" && credential !== null && maker.toLowerCase() === learner.toLowerCase() && (free ? spent === 0n && receipt.from.toLowerCase() !== learner.toLowerCase() : spent >= lesson.priceWei),
    `lesson ${lesson.place} ${lesson.name} (${free ? "free, through the relay" : "paid"}): chip ${taped.circuitId} ${afterTapeOut === "passed" ? "passed inside the tape-out" : `was "${afterTapeOut}", then passed after ${rounds} grading call${rounds === 1 ? "" : "s"}, ${chip.testsDone} of ${chip.testsTotal} tests`}; tape-out gas ${receipt.gasUsed}; credential ${credential?.tokenId ?? "none"}; learner spent ${formatEther(spent)} OKB`,
  );
}

// The free path answers a lesson already passed with a refusal the page has words for.
if (!paidOnly && last >= 1) {
  const refused = await code(tapeOutFree(client, provider, learner, course[0]!, designFor(1, mine), await forkTokens(TOKENS, learner), RELAY));
  // On a short run this is the fourth free request inside a minute, and the relay allows one person
  // three: it then refuses for that reason before it looks at the lesson. Either refusal is right.
  check(["no-tries", "already-passed", "slow-down"].includes(refused), `a second free chip for a lesson already passed is refused as "${refused}"`);
}

console.log(`the course cost this learner ${formatEther(started - (await client.getBalance({ address: learner })))} OKB in all, on the fork`);
console.log(failed === 0 ? "all tape-out checks pass" : `${failed} tape-out check(s) FAILED`);
process.exit(failed === 0 ? 0 : 1);
