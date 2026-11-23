// npm run abi: writes src/lib/abi.ts from the compiled contracts in packages/contracts/out (run
// `forge build` there first). Only what the site calls is kept, plus every error, so a refusal can be
// named. The contracts cannot be upgraded, so this file changes only if new ones are deployed.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = (name) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../contracts/out/${name}.sol/${name}.json`, import.meta.url)), "utf8")).abi;

const WANTED = {
  Fab: {
    functions: ["tapeOut", "designDigest", "priceOf", "isFree", "freeTriesLeft", "freeTriesUsed", "freeTriesPerLesson", "paused", "relay", "dailyFreeCap", "freeChipsToday", "freeDay", "okbFloat", "makerOf"],
    events: ["ChipTapedOut"],
  },
  Grader: {
    functions: ["statusOf", "grade", "gasToFinish", "passOf", "passesOf", "chip", "sameDesignAs", "recordOf"],
    events: ["Graded", "GradingPaused"],
  },
  Credential: {
    functions: ["tokenOf", "tokenURI"],
    events: [],
  },
};

const strip = (item) => JSON.parse(JSON.stringify(item, (key, value) => (key === "internalType" ? undefined : value)));
const key = (item) => `${item.type}:${item.name}(${(item.inputs ?? []).map((i) => i.type).join(",")})`;

let text = "// Written by scripts/make-abi.mjs from the compiled contracts. Do not edit by hand.\n";
const errors = new Map();
for (const [name, want] of Object.entries(WANTED)) {
  const abi = out(name);
  const kept = [];
  for (const fn of want.functions) {
    const found = abi.filter((x) => x.type === "function" && x.name === fn);
    if (found.length !== 1) throw new Error(`${name}.${fn}: expected one, found ${found.length}`);
    kept.push(strip(found[0]));
  }
  for (const ev of want.events) {
    const found = abi.filter((x) => x.type === "event" && x.name === ev);
    if (found.length !== 1) throw new Error(`${name}.${ev}: expected one, found ${found.length}`);
    kept.push(strip(found[0]));
  }
  for (const e of abi.filter((x) => x.type === "error")) errors.set(key(e), strip(e));
  const constant = `${name[0].toLowerCase()}${name.slice(1)}Abi`;
  text += `\nexport const ${constant} = ${JSON.stringify(kept, null, 2)} as const;\n`;
}
const sorted = [...errors.values()].sort((a, b) => a.name.localeCompare(b.name));
text += `\n/** Every error the Fab, the Grader and the Credential can answer with, so a refusal can be named. */\nexport const errorsAbi = ${JSON.stringify(sorted, null, 2)} as const;\n`;

writeFileSync(fileURLToPath(new URL("../src/lib/abi.ts", import.meta.url)), text);
console.log(`wrote src/lib/abi.ts: ${sorted.length} errors`);
