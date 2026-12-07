// npm run card: photographs the link preview picture from the lab page at exactly 1200 by 630 and
// writes it as a picture. Serve the local build first (node scripts/site.mjs --serve-only --port 3110).
//
//   node scripts/make-card.mjs [--url http://localhost:3110/lab/card/] [--out <file.jpg or .png>] [--size 1200x630]
//
// The X header picture: --url http://localhost:3110/lab/banner/ --size 1500x500 --out <file.jpg>
//
// The default output is src/app/opengraph-image.jpg, which Next names in every page's preview tags.
// A .jpg name gets a JPEG (a third of the PNG's bytes, which matters for the copy stored on X Layer).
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
const [width, height] = valueOf("--size", "1200x630").split("x").map(Number);
if (!(width > 0 && height > 0)) {
  console.error("make-card: --size takes WIDTHxHEIGHT, for example 1500x500");
  process.exit(1);
}
const out = resolve(web, valueOf("--out", "src/app/opengraph-image.jpg"));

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
if (page === null || !page.ok || !/id="(social-card|x-banner)"/.test(await page.text())) {
  console.error(`make-card: ${url} does not show the card; build with node scripts/site.mjs --build-only and serve it`);
  process.exit(1);
}

const profile = mkdtempSync(join(tmpdir(), "sillu-card-"));
const shot = join(profile, "card.png");
const run = spawnSync(
  browsers[0],
  ["--headless=new", `--user-data-dir=${profile}`, "--hide-scrollbars", "--force-device-scale-factor=1", `--window-size=${width},${height}`, "--virtual-time-budget=8000", "--no-first-run", `--screenshot=${shot}`, url],
  { encoding: "utf8", timeout: 120_000 },
);
if (!existsSync(shot) || statSync(shot).size === 0) {
  rmSync(profile, { recursive: true, force: true });
  console.error(`make-card: the browser wrote no picture (${run.status}): ${(run.stderr || "").slice(0, 300)}`);
  process.exit(1);
}

const sharp = createRequire(import.meta.url)(join(web, "node_modules/sharp"));
const image = sharp(shot);
await (/\.jpe?g$/i.test(out) ? image.jpeg({ quality: 88, mozjpeg: true }) : image.png({ compressionLevel: 9 })).toFile(out);
rmSync(profile, { recursive: true, force: true });
const meta = await sharp(out).metadata();
if (meta.width !== width || meta.height !== height) {
  console.error(`make-card: the picture is ${meta.width} by ${meta.height}, not ${width} by ${height}`);
  process.exit(1);
}
console.log(`make-card: ${out}, ${meta.width} by ${meta.height}, ${statSync(out).size} bytes`);
