// npm run dev: starts wrangler dev with a relay key made fresh for this run. The key reaches wrangler
// only through its environment (CLOUDFLARE_INCLUDE_PROCESS_ENV), never as an argument, so it shows in
// no process list, and it is written nowhere. It is a throwaway: no Fab names it, so it can sign
// nothing that counts. The production key exists only in Cloudflare's secret store.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const key = generatePrivateKey();
console.log(`throwaway relay for this run: ${privateKeyToAccount(key).address}`);

// Named with --env-file, an empty file takes the place of packages/relay/.env, which wrangler would
// otherwise read for local variables. The file must exist: a missing one stops wrangler.
const emptyDir = mkdtempSync(join(tmpdir(), "sillu-relay-dev-"));
const emptyEnv = join(emptyDir, "empty.env");
writeFileSync(emptyEnv, "");
const removeEmpty = () => rmSync(emptyDir, { recursive: true, force: true });

const wrangler = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
const child = spawn(process.execPath, [wrangler, "dev", "--env-file", emptyEnv, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, CLOUDFLARE_INCLUDE_PROCESS_ENV: "true", RELAY_PRIVATE_KEY: key },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => {
  removeEmpty();
  process.exit(code ?? (signal === null ? 0 : 1));
});
