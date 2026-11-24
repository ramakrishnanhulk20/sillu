// npm run check:docs: holds the docs pages (content/docs) against the things they describe.
//
//   - every address written in a page is one Sillu really uses, and the site's own list of them
//     equals the deployment record in packages/contracts/deployments/xlayer-mainnet.json;
//   - the three diagrams of ARCHITECTURE.md appear in the docs unchanged;
//   - every link between pages leads to a page that exists, and every page is in the sidebar;
//   - every answer the docs quote for a command is what X Layer gives right now;
//   - the writing rules: no long dash, none of the words the house style bans.
//
// Reads only. The live part asks X Layer mainnet and costs nothing.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, http, parseAbi } from "viem";
import { CREDENTIAL, FAB, GRADER, SILLU_CIRCUITS } from "../src/lib/course.ts";
import { SILLU_CONTRACTS, TAPEOUT_CONTRACTS } from "../src/lib/deployment.ts";
import { REFERENCE_MAKER, RPC_URLS } from "../src/lib/site.ts";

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

console.log(failed === 0 ? "all docs checks pass" : `${failed} docs checks FAILED`);
process.exit(failed === 0 ? 0 : 1);
