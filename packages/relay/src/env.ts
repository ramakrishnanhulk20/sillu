import type { RateLimiter } from "./ratelimit";
import type { Sender } from "./sender";

/** The Worker's bindings. Every setting is read through loadConfig, never straight from here. */
export interface RelayEnv {
  RATE_LIMITER: DurableObjectNamespace<RateLimiter>;
  SENDER: DurableObjectNamespace<Sender>;
  IP_MINUTE_LIMIT: RateLimit;
  [setting: string]: unknown;
}
