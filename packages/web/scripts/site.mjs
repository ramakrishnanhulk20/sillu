// npm run site: builds the site and serves the built files on port 3100. This is the same static
// export that gets published, and it holds a few dozen megabytes of memory where a dev server left
// running holds a gigabyte or more.
//
// npm run fork:site (the same script with --fork): builds the site to read the private fork that
// `npm run fork` started instead of X Layer, with the fork's own test wallet in place of sign-in,
// and serves it on port 3101. It is a build, not a second dev server: two dev servers in one folder
// rewrite each other's generated files without end. Add --real-sign-in to keep Privy sign-in, so
// that only the chain and the relay are the local ones.
//
// --serve-only serves the last build as it is: a moment and almost no memory, where a build needs a
// gigabyte or two for half a minute. Run without it after changing the code, or with --build-only
// when the server is already up.
import { spawnSync } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const has = (flag) => process.argv.includes(flag);
const fork = has("--fork");
const realSignIn = has("--real-sign-in");
// --port <n> serves somewhere else, for the day another program on this machine holds the usual port.
const asked = process.argv.indexOf("--port");
const port = asked === -1 ? (fork ? 3101 : 3100) : Number(process.argv[asked + 1]);
const folder = fork ? ".next-fork" : ".next-site";
const web = fileURLToPath(new URL("..", import.meta.url));
const out = join(web, folder);

const forkEnv = {
  NEXT_PUBLIC_RPC_URL: "http://127.0.0.1:8547",
  NEXT_PUBLIC_RELAY_URL: "http://127.0.0.1:8787",
  ...(realSignIn ? {} : { NEXT_PUBLIC_FORK_WALLET: "1", NEXT_PUBLIC_FORK_TOKENS_URL: "http://127.0.0.1:8788/tokens" }),
};

if (has("--serve-only")) {
  if (!existsSync(join(out, "index.html"))) {
    console.error(`site: nothing has been built into ${folder} yet; run it once without --serve-only`);
    process.exit(1);
  }
} else {
  const built = spawnSync(process.execPath, [join(web, "node_modules/next/dist/bin/next"), "build"], {
    cwd: web,
    stdio: "inherit",
    env: { ...process.env, NEXT_DIST_DIR: folder, SILLU_LAB: "1", ...(fork ? forkEnv : {}) },
  });
  if (built.status !== 0) process.exit(built.status ?? 1);
  // The files a page's links pre-load, written again under the names a browser asks for.
  const flat = spawnSync(process.execPath, [join(web, "scripts/flatten-segments.mjs"), out], { cwd: web, stdio: "inherit" });
  if (flat.status !== 0) process.exit(flat.status ?? 1);
  // A server already running on the port reads the folder afresh on every request, so it serves the
  // new build at once and needs no restart.
  if (has("--build-only")) process.exit(0);
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname));
  let file = join(out, path);
  if (!file.startsWith(out)) file = out;
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  const found = existsSync(file) && statSync(file).isFile();
  if (!found) file = join(out, "404.html");
  res.writeHead(found ? 200 : 404, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
  createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => {
  const what = fork ? `the fork site (${realSignIn ? "Privy sign-in" : "the fork's test wallet"})` : "the site";
  console.log(`${what} is at http://localhost:${port}/  Stop with Ctrl+C.`);
});
