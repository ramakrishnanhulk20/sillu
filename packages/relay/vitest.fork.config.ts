import { readFileSync } from "node:fs";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { privateKeyToAccount } from "viem/accounts";

// The relay's real key, from the git-ignored .dev.vars, because the fork's Fab names its address as
// the relay. It goes straight into the Worker's bindings and is never printed.
function devVar(name: string): string {
  const text = readFileSync(new URL("./.dev.vars", import.meta.url), "utf8");
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (line === undefined) throw new Error(`${name} is missing from .dev.vars`);
  return line.slice(name.length + 1).trim();
}

const relayKey = devVar("RELAY_PRIVATE_KEY");

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          FAB_ADDRESS: "0x223A525F6C129A56049e91f1469E41474a0E9528",
          CHAIN_ID: "196",
          RPC_URLS: process.env.FORK_RPC_URL ?? "http://127.0.0.1:8546",
          PRIVY_APP_ID: "sillu-fork-app",
          PRIVY_VERIFICATION_KEY: "",
          ALLOWED_ORIGINS: "https://sillu.test",
          RATE_IDENTITY_PER_DAY: "12",
          // One learner sends four requests inside a minute here; the production limit is 3.
          RATE_IDENTITY_PER_MINUTE: "10",
          RATE_ADDRESS_PER_DAY: "12",
          RATE_IP_PER_DAY: "40",
          MAX_FEE_GWEI: "0.05",
          RELAY_PRIVATE_KEY: relayKey,
          FORK_RELAY_ADDRESS: privateKeyToAccount(relayKey as `0x${string}`).address,
        },
      },
    }),
  ],
  test: {
    include: ["test/fork/**/*.fork.test.ts"],
    // The PROOF lines are the point of this run, so they print even when the test passes.
    silent: false,
    testTimeout: 300_000,
    hookTimeout: 120_000,
  },
});
