import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

// Audit copy of vitest.fork.config.ts that picks up test/audit/*.fork.test.ts. A throwaway relay key
// per run; the fork is the anvil on port 8546 only.
const relayKey = generatePrivateKey();
// The plugin asks wrangler for local variables, and wrangler would read packages/relay/.env for them.
// This switch stops it; the Worker's settings here come only from the bindings below. Wrangler then
// warns that the required secret is missing: the bindings supply it for every test.
process.env.CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV = "false";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          FREE_PATH_OPEN: "true",
          FAB_ADDRESS: "0x223A525F6C129A56049e91f1469E41474a0E9528",
          CHAIN_ID: "196",
          RPC_URLS: process.env.FORK_RPC_URL ?? "http://127.0.0.1:8546",
          PRIVY_APP_ID: "sillu-fork-app",
          PRIVY_VERIFICATION_KEY: "",
          ALLOWED_ORIGINS: "https://sillu.test",
          RATE_IDENTITY_PER_DAY: "12",
          RATE_IDENTITY_PER_MINUTE: "10",
          RATE_ADDRESS_PER_DAY: "12",
          RATE_IP_PER_DAY: "40",
          MAX_FEE_GWEI: "0.05",
          RELAY_PRIVATE_KEY: relayKey,
          FORK_RELAY_ADDRESS: privateKeyToAccount(relayKey).address,
        },
      },
    }),
  ],
  test: {
    include: ["test/audit/**/*.audit-fork.ts"],
    silent: false,
    testTimeout: 300_000,
    hookTimeout: 180_000,
  },
});
