// npm run card: photographs the link preview picture from the lab page at exactly 1200 by 630 and
// writes it as a PNG. Serve the local build first (node scripts/site.mjs --serve-only --port 3110).
//
//   node scripts/make-card.mjs [--url http://localhost:3110/lab/card/] [--out <file.png>]
//
// The default output is src/app/opengraph-image.png, which Next names in every page's preview tags.
// Uses a Chromium browser already on this machine, headless, with a fresh profile of its own, so it
// never opens or touches anyone's browsing data.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const valueOf = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const url = valueOf("--url", "http://localhost:3110/lab/card/");
const out = resolve(web, valueOf("--out", "src/app/opengraph-image.png"));

const browsers = [
  process.env.CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter((p) => p !== undefined && existsSync(p));
if (browsers.length === 0) {
  console.error("make-card: no Chromium browser found; set CHROME to one");
  process.exit(1);
}

const page = await fetch(url).catch(() => null);
if (page === null || !page.ok || !(await page.text()).includes("social-card")) {
  console.error(`make-card: ${url} does not show the card; build with node scripts/site.mjs --build-only and serve it`);
  process.exit(1);
}

const profile = mkdtempSync(join(tmpdir(), "sillu-card-"));
const run = spawnSync(
  browsers[0],
  ["--headless=new", `--user-data-dir=${profile}`, "--hide-scrollbars", "--force-device-scale-factor=1", "--window-size=1200,630", "--virtual-time-budget=8000", "--no-first-run", `--screenshot=${out}`, url],
  { encoding: "utf8", timeout: 120_000 },
);
rmSync(profile, { recursive: true, force: true });
if (!existsSync(out) || statSync(out).size === 0) {
  console.error(`make-card: the browser wrote no picture (${run.status}): ${(run.stderr || "").slice(0, 300)}`);
  process.exit(1);
}

const sharp = createRequire(import.meta.url)(join(web, "node_modules/sharp"));
const meta = await sharp(out).metadata();
if (meta.width !== 1200 || meta.height !== 630) {
  console.error(`make-card: the picture is ${meta.width} by ${meta.height}, not 1200 by 630`);
  process.exit(1);
}
console.log(`make-card: ${out}, ${meta.width} by ${meta.height}, ${statSync(out).size} bytes`);
