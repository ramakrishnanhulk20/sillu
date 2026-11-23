// npm run fork:site: builds the site to read the private fork that `npm run fork` started instead of
// X Layer, with the fork's own test wallet in place of sign-in, and serves the built files on port
// 3101. It is a build, not a second dev server: two dev servers in one folder rewrite each other's
// generated files without end. What is served is the same static export that gets published.
// With --real-sign-in the site keeps Privy sign-in and only the chain and the relay are the local ones.
// Run it again after changing the code.
import { spawnSync } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 3101;
const realSignIn = process.argv.includes("--real-sign-in");
const web = fileURLToPath(new URL("..", import.meta.url));
const out = join(web, ".next-fork");

const built = spawnSync(process.execPath, [join(web, "node_modules/next/dist/bin/next"), "build"], {
  cwd: web,
  stdio: "inherit",
  env: {
    ...process.env,
    NEXT_DIST_DIR: ".next-fork",
    NEXT_PUBLIC_RPC_URL: "http://127.0.0.1:8547",
    NEXT_PUBLIC_RELAY_URL: "http://127.0.0.1:8787",
    ...(realSignIn ? {} : { NEXT_PUBLIC_FORK_WALLET: "1", NEXT_PUBLIC_FORK_TOKENS_URL: "http://127.0.0.1:8788/tokens" }),
  },
});
if (built.status !== 0) process.exit(built.status ?? 1);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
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
}).listen(PORT, "127.0.0.1", () => console.log(`the fork site is at http://localhost:${PORT}/lab/lesson/  (${realSignIn ? "Privy sign-in" : "the fork's test wallet"}). Stop with Ctrl+C.`));
