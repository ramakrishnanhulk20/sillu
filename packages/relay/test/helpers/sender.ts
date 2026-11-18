import { runInDurableObject } from "cloudflare:test";
import type { RelayEnv } from "../../src/env";

/**
 * Clears the record the Worker's sender keeps: the last block it saw one of its transactions mined in,
 * and its next nonce. Against a real chain that record only ever moves forward, as the chain does. A
 * test that starts a fresh fake chain, at its first block and with the relay's nonce at zero, starts
 * the sender fresh as well, or the sender would rightly take the new chain for one that went back.
 */
export async function freshSender(env: RelayEnv): Promise<void> {
  await runInDurableObject(env.SENDER.getByName("sender"), async (_instance, state) => {
    await state.storage.deleteAll();
  });
}
