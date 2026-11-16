import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

// A fresh relay key for every run, so no key is ever written in a file. Small rate limits keep the
// limit tests short; the defaults in wrangler.jsonc are what production runs. The free path is open
// here because the tests exercise it; production ships with it shut, and route.test.ts covers that.
const relayKey = generatePrivateKey();
// wrangler.jsonc requires this secret, and the plugin looks for it in the environment first: the
// throwaway goes there too, so nothing suggests putting a key in .dev.vars or .env.
process.env.RELAY_PRIVATE_KEY = relayKey;

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          FREE_PATH_OPEN: "true",
          FAB_ADDRESS: "0x223A525F6C129A56049e91f1469E41474a0E9528",
          CHAIN_ID: "196",
          RPC_URLS: "https://rpc.test.invalid,https://rpc2.test.invalid",
          PRIVY_APP_ID: "sillu-test-app",
          PRIVY_VERIFICATION_KEY: "",
          ALLOWED_ORIGINS: "https://sillu.test,http://localhost:3000",
          RATE_IDENTITY_PER_DAY: "6",
          RATE_IDENTITY_PER_MINUTE: "3",
          RATE_ADDRESS_PER_DAY: "4",
          RATE_IP_PER_DAY: "5",
          MAX_FEE_GWEI: "0.05",
          RELAY_PRIVATE_KEY: relayKey,
          TEST_RELAY_ADDRESS: privateKeyToAccount(relayKey).address,
        },
      },
    }),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["test/fork/**"],
  },
});
