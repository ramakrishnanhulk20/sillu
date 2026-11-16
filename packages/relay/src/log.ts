/**
 * One request, one line. Every field is a value the relay produced itself: a fixed code and reason
 * tag, a lesson number, a checksummed address and a hash of the Privy user id. Never a token, a key,
 * a signature, an IP address or text from a provider (R7).
 */
export interface LogLine {
  route: "free-tape-out" | "health" | "preflight" | "other";
  code: string;
  status: number;
  ms: number;
  lesson?: string;
  signer?: string;
  id?: string;
  reason?: string;
  tx?: string;
}

/** Writes the line as JSON to the Worker's log. */
export function logLine(line: LogLine): void {
  console.log(JSON.stringify(line));
}
