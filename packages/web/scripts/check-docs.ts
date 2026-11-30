// npm run check:docs: holds the docs pages (content/docs) and the README against the things they describe.
//
//   - every address written in a page is one Sillu really uses, and the site's own list of them
//     equals the deployment record in packages/contracts/deployments/xlayer-mainnet.json;
//   - the three diagrams of ARCHITECTURE.md appear in the docs unchanged;
//   - every link between pages leads to a page that exists, and every page is in the sidebar;
//   - every answer the docs quote for a command is what X Layer gives right now;
//   - the writing rules: no long dash, none of the words the house style bans;
//   - the README: the same addresses, diagrams and writing rules; every link leads to a file that is
//     published and a heading that exists; every transaction is in the deployment record; its code
//     example is the docs page's; and each thing it says about the course today is what X Layer says.
//
// Reads only. The live part asks X Layer mainnet and costs nothing.
//
// With --launch it also requires what must be true on the day the repository goes public: the README
// links a live site that answers, its judge path no longer runs on localhost, and the course is open.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, formatEther, http, parseAbi } from "viem";
import { CREDENTIAL, FAB, GRADER, SILLU_CIRCUITS, loadCourse } from "../src/lib/course.ts";
import { SILLU_CONTRACTS, TAPEOUT_CONTRACTS } from "../src/lib/deployment.ts";
import { REFERENCE_MAKER, RPC_URLS, TEAM_WALLETS } from "../src/lib/site.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const docsDir = here("../content/docs/");
const repo = here("../../../");

let failed = 0;
function check(name: string, pass: boolean, detail = "") {
  if (!pass) failed += 1;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : `: ${detail}`}`);
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

const all = files(docsDir);
const pages = all.filter((f) => f.endsWith(".mdx"));
const slugOf = (file: string) => relative(docsDir, file).replaceAll("\\", "/").replace(/\.mdx$/, "").replace(/(^|\/)index$/, "");
const text = new Map(pages.map((f) => [slugOf(f), readFileSync(f, "utf8")]));
check("the docs have their pages", pages.length >= 14, `${pages.length} pages`);

// Addresses: the site's list against the deployment record, then every page against the list.
const record = JSON.parse(readFileSync(join(repo, "packages/contracts/deployments/xlayer-mainnet.json"), "utf8"));
const listed = new Map([...SILLU_CONTRACTS, ...TAPEOUT_CONTRACTS].map((c) => [c.key, c.address]));
const wanted: Record<string, string> = {
  treasury: record.sillu.treasury,
  circuits: record.sillu.processorCircuits,
  parts: record.sillu.processorTransistors,
  evalProbe: record.sillu.evalProbe,
  factory: record.tapeout.factory,
  bem: record.tapeout.bem,
  lessonBook: record.course.lessonBook,
  credential: record.course.credential,
  grader: record.course.grader,
  fab: record.course.fab,
  courseRevision: record.course.revision.courseRevision,
};
const wrong = Object.entries(wanted).filter(([key, address]) => listed.get(key)?.toLowerCase() !== address.toLowerCase());
check("the site's list of contracts equals the deployment record", wrong.length === 0, wrong.map(([k]) => k).join(", "));

const known = new Set([...listed.values(), REFERENCE_MAKER, record.course.operator, record.course.payout].map((a) => a.toLowerCase()));
const strays: string[] = [];
for (const [slug, body] of text) for (const found of body.match(/0x[0-9a-fA-F]{40}\b/g) ?? []) if (!known.has(found.toLowerCase())) strays.push(`${slug}: ${found}`);
check("every address written in a page is one Sillu uses", strays.length === 0, strays.join("; "));

// Diagrams.
const charts = [...readFileSync(join(repo, "ARCHITECTURE.md"), "utf8").matchAll(/```mermaid\r?\n([\s\S]*?)```/g)].map((m) => m[1]!.replaceAll("\r\n", "\n"));
const everything = [...text.values()].join("\n").replaceAll("\r\n", "\n");
const present = charts.filter((chart) => everything.includes(chart)).length;
check("the diagrams of ARCHITECTURE.md are in the docs unchanged", charts.length === 3 && present === 3, `${present} of ${charts.length}`);

// Links and the sidebar.
const broken: string[] = [];
for (const [slug, body] of text) {
  for (const [, target] of body.matchAll(/\]\((\/[^)\s]*)\)/g)) {
    const path = target!.split("#")[0]!;
    const ok = path.startsWith("/docs") ? text.has(path.replace(/^\/docs\/?/, "").replace(/\/$/, "")) : /^\/(lessons\/(\d{1,2}\/)?|verify\/)$/.test(path);
    if (!ok) broken.push(`${slug} -> ${target}`);
  }
}
check("every link between pages leads somewhere", broken.length === 0, broken.join("; "));

const inSidebar = new Set<string>();
for (const meta of all.filter((f) => f.endsWith("meta.json"))) {
  const folder = relative(docsDir, join(meta, "..")).replaceAll("\\", "/");
  for (const page of JSON.parse(readFileSync(meta, "utf8")).pages as string[]) inSidebar.add(slugOf(join(docsDir, folder, `${page}.mdx`)));
}
const unlisted = [...text.keys()].filter((slug) => !inSidebar.has(slug));
check("every page is in the sidebar", unlisted.length === 0, unlisted.join(", "));
check("every page has a title and a description", [...text.values()].every((body) => /^---\r?\ntitle: .+\r?\ndescription: .+\r?\n---/.test(body)));

// Writing rules.
const dash = String.fromCharCode(8212);
const banned = /\b(delve|seamless|robust|leverage|cutting-edge|empower|unlock|revolutioni[sz]e|game-changer)/i;
const badWriting = [...text].filter(([, body]) => body.includes(dash) || banned.test(body)).map(([slug]) => slug);
check("no long dash and none of the banned words", badWriting.length === 0, badWriting.join(", "));

// The README, at the root of the repository.
const readme = readFileSync(join(repo, "README.md"), "utf8").replaceAll("\r\n", "\n");
const readmeStrays = (readme.match(/0x[0-9a-fA-F]{40}\b/g) ?? []).filter((found) => !known.has(found.toLowerCase()));
check("every address in the README is one Sillu uses", readmeStrays.length === 0, readmeStrays.join(", "));
check("the diagrams of ARCHITECTURE.md are in the README unchanged", charts.length === 3 && charts.every((chart) => readme.includes(chart)));
check("the README keeps the writing rules", !readme.includes(dash) && !banned.test(readme));

// A link in the README must lead to a file that is published (it exists and git does not ignore it)
// and, when it names a heading, to one that is there. Headings are slugged the way GitHub does.
const slug = (heading: string) => heading.toLowerCase().replace(/[^a-z0-9 -]/g, "").trim().replaceAll(" ", "-");
const headingsOf = (markdown: string) => new Set([...markdown.matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1]!)));
const headings = new Map<string, Set<string>>([["", headingsOf(readme)]]);
const deadLinks: string[] = [];
for (const [, target] of readme.matchAll(/(?:\]\(|(?:href|src)=")([^)"\s]+)/g)) {
  if (/^https?:/.test(target!)) continue;
  const [path, anchor] = target!.split("#") as [string, string | undefined];
  const published = path === "" || (existsSync(join(repo, path)) && spawnSync("git", ["check-ignore", "-q", path], { cwd: repo }).status === 1);
  if (!published) {
    deadLinks.push(target!);
    continue;
  }
  if (anchor === undefined) continue;
  if (!headings.has(path)) headings.set(path, headingsOf(readFileSync(join(repo, path), "utf8")));
  if (!headings.get(path)!.has(anchor)) deadLinks.push(target!);
}
check("every link in the README leads to a published file and a heading that exists", deadLinks.length === 0, deadLinks.join(", "));

const recordText = JSON.stringify(record).toLowerCase();
const linkedTx = [...readme.matchAll(/\/tx\/(0x[0-9a-f]{64})/g)].map((m) => m[1]!);
const unknownTx = linkedTx.filter((hash) => !recordText.includes(hash));
check("every transaction the README links is in the deployment record", linkedTx.length > 0 && unknownTx.length === 0, unknownTx.join(", "));

const example = (source: string) => source.replaceAll("\r\n", "\n").match(/```ts\n([\s\S]*?)```/)?.[1];
check("the README's code example is the one on the docs page", example(readme) !== undefined && example(readme) === example(text.get("developers/read-a-pass") ?? ""));

// What the docs say X Layer answers, asked of X Layer now.
const client = createPublicClient({ transport: http(RPC_URLS[0]!, { timeout: 20_000, retryCount: 3, retryDelay: 800 }) });
const abi = parseAbi([
  "function eval(uint256 circuitId, bytes inputs) view returns (bytes)",
  "function step(uint256 circuitId, bytes state, bytes inputs) view returns (bytes, bytes)",
  "function netlist(uint256 circuitId) view returns (bytes)",
  "function passedBy(uint256 circuitId) view returns (address)",
  "function statusOf(uint256 circuitId) view returns (uint8, uint32, uint32)",
  "function locked(uint256 tokenId) view returns (bool)",
  "function grader() view returns (address)",
  "function credential() view returns (address)",
]);
const read = <T>(address: string, functionName: string, args: unknown[] = []) => client.readContract({ address: address as `0x${string}`, abi, functionName, args } as never) as Promise<T>;
const quoted = (needle: string) => everything.includes(needle);

check("chip 1 answers 0x01 for input 0, as quoted", (await read<string>(SILLU_CIRCUITS, "eval", [1n, "0x00"])) === "0x01" && quoted("0x01"));
check("chip 1's wiring is the seven bytes quoted", (await read<string>(SILLU_CIRCUITS, "netlist", [1n])) === "0x00000002000002" && quoted("0x00000002000002"));
const maker = await read<string>(GRADER, "passedBy", [19n]);
check("chip 19 was passed by the wallet quoted", maker.toLowerCase() === REFERENCE_MAKER.toLowerCase() && quoted(maker));
const status = await read<readonly [number, number, number]>(GRADER, "statusOf", [19n]);
check("chip 19 stands at Passed, 3 of 3", status.join(",") === "3,3,3");
const beat = await read<readonly [string, string]>(SILLU_CIRCUITS, "step", [19n, "0x", "0x09"]);
check("the computer answers 0x1100 twice for LDI 1, as quoted", beat[0] === "0x1100" && beat[1] === "0x1100" && quoted("0x1100"));
check("credential 16 is locked", (await read<boolean>(CREDENTIAL, "locked", [16n])) === true);
check("the Fab names the Grader and the Grader names the Credential", (await read<string>(FAB, "grader")).toLowerCase() === GRADER.toLowerCase() && (await read<string>(GRADER, "credential")).toLowerCase() === CREDENTIAL.toLowerCase());

// What the README says about the course today, asked of X Layer today. Each sentence must be there
// exactly when it is true, so the README cannot keep saying something the chain has moved past.
const stateAbi = parseAbi([
  "function okbIncome() view returns (uint256)",
  "function okbFloat() view returns (uint256)",
  "function dailyFreeCap() view returns (uint64)",
  "function nextId() view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
  "function makerOf(uint256 circuitId) view returns (address)",
]);
const ask = (address: string, functionName: string, args: unknown[] = []) => client.readContract({ address: address as `0x${string}`, abi: stateAbi, functionName, args } as never) as Promise<bigint>;
const bem = TAPEOUT_CONTRACTS.find((c) => c.key === "bem")!.address;
const [income, okbFloat, cap, chipsMade, bemFloat] = await Promise.all([ask(FAB, "okbIncome"), ask(FAB, "okbFloat"), ask(FAB, "dailyFreeCap"), ask(SILLU_CIRCUITS, "nextId"), ask(bem, "balanceOf", [FAB])]);
const course = await loadCourse(client as never);
const says = (sentence: string) => readme.includes(sentence);

check("the README quotes what X Layer answers", says("0x01") && says("0x1100") && says(maker));
check("the README counts 16 lessons, and the course has 16", says("16 lessons on chain") && course.length === 16);
check("the README's price is every lesson's price", says("Every lesson is 0.004 OKB today") === course.every((lesson) => lesson.priceWei === 4_000_000_000_000_000n));
// The README names the free lessons as "the first N", so they must be the first N on chain, and the
// whole-course price it gives must be the sum of the paid lessons' prices. A sentence may wrap.
const flat = readme.replace(/\s+/g, " ");
const freePlaces = course.filter((lesson) => lesson.free).map((lesson) => lesson.place);
const firstN = freePlaces.every((place, i) => place === i + 1);
const counted = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][freePlaces.length] ?? String(freePlaces.length);
const wholeCourse = formatEther(course.filter((lesson) => !lesson.free).reduce((sum, lesson) => sum + lesson.priceWei, 0n));
check("the README's free lessons are the chain's", firstN && flat.includes(`The first ${counted} lessons are marked free`), `chain: ${freePlaces.join(", ")}`);
check("the README's price for the whole course is the chain's", flat.includes(`first ${counted} lessons free | ${wholeCourse} |`), `${wholeCourse} OKB`);
check("the README says income is zero exactly while it is", says("Income so far is zero") === (income === 0n), `income ${income}`);
check("the README says the Fab holds no float exactly while it holds none", says("The Fab holds no float") === (okbFloat === 0n && bemFloat === 0n), `OKB ${okbFloat}, BEM ${bemFloat}`);
check("the README says the daily free cap is 0 exactly while it is", says("the daily free cap is 0") === (cap === 0n), `cap ${cap}`);
// A learner outside the team is a wallet, not in TEAM_WALLETS, that made a chip through the Fab.
// Chips 1 to 19 came before the course opened: the team's, and two taped out around the Fab.
const makers = await Promise.all(
  Array.from({ length: Math.max(0, Number(chipsMade) - 19) }, (_, i) => ask(FAB, "makerOf", [BigInt(20 + i)]).then((m) => String(m).toLowerCase()).catch(() => null)),
);
const team = new Set(TEAM_WALLETS.map((wallet) => wallet.toLowerCase()));
const outside = new Set(makers.filter((maker): maker is string => maker !== null && !team.has(maker)));
check("the README says no outside learner yet exactly while none has made a chip", says("| Learners outside the team | None yet. |") === (outside.size === 0), `${outside.size} outside, ${chipsMade} chips`);

if (process.argv.includes("--launch")) {
  const link = readme.match(/<a href="(https:\/\/[^"]+)">Live app<\/a>/)?.[1];
  let answers = false;
  if (link !== undefined) {
    try {
      const page = await fetch(link);
      answers = page.ok && (await page.text()).includes("Sillu");
    } catch {
      answers = false;
    }
  }
  check("launch: the README links a live site that answers", answers, link ?? "no Live app link");
  const judgePath = readme.split("## The two-minute judge path")[1]?.split("\n## ")[0] ?? "";
  check("launch: the judge path does not run on localhost", judgePath !== "" && !judgePath.includes("localhost"));
  check("launch: the course is open", cap > 0n && okbFloat > 0n && bemFloat > 0n, `cap ${cap}, OKB ${okbFloat}, BEM ${bemFloat}`);
}

console.log(failed === 0 ? "all docs checks pass" : `${failed} docs checks FAILED`);
process.exit(failed === 0 ? 0 : 1);
