// Covers the request schema and the size-capped body reader. Does not cover what the route does with
// a refusal (route.test.ts) or whether a well-formed design is one the Fab will accept.
import { describe, expect, it } from "vitest";
import { MAX_BODY_BYTES, parseFreeTapeOut, readJsonBody, toWire } from "../src/schema";
import { RelayError } from "../src/errors";

const valid = {
  design: {
    learner: "0x8Bc0b3Fd444F31b351D90c8f3Af5d71A04e4f57c",
    lessonId: "1",
    netlistHash: `0x${"ab".repeat(32)}`,
    nIn: 1,
    nOut: "1",
    nonce: 0,
    deadline: "1800000000",
  },
  signature: `0x${"11".repeat(64)}1b`,
  netlist: "0x00000002000002",
};

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    return err instanceof RelayError ? err.code : "THREW_OTHER";
  }
  return undefined;
}

async function codeAsync(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (err) {
    return err instanceof RelayError ? err.code : "THREW_OTHER";
  }
  return undefined;
}

describe("parseFreeTapeOut", () => {
  it("accepts decimal strings and safe integers, and normalises hex", () => {
    const r = parseFreeTapeOut({ ...valid, netlist: "0x00000002000002".toUpperCase().replace("0X", "0x") });
    expect(r.design.lessonId).toBe(1n);
    expect(r.design.nOut).toBe(1);
    expect(r.netlist).toBe("0x00000002000002");
    expect(parseFreeTapeOut(toWire(r))).toEqual(r);
  });

  it("refuses every malformed field with BAD_REQUEST", () => {
    const cases: unknown[] = [
      { ...valid, extra: 1 },
      { ...valid, design: { ...valid.design, extra: 1 } },
      { ...valid, design: { ...valid.design, learner: "0x1234" } },
      { ...valid, design: { ...valid.design, learner: valid.design.learner.toLowerCase().replace("b", "B") } },
      { ...valid, design: { ...valid.design, lessonId: "-1" } },
      { ...valid, design: { ...valid.design, lessonId: "01" } },
      { ...valid, design: { ...valid.design, lessonId: 1.5 } },
      { ...valid, design: { ...valid.design, lessonId: 2 ** 60 } },
      { ...valid, design: { ...valid.design, nIn: 2 ** 32 } },
      { ...valid, design: { ...valid.design, nonce: (2n ** 256n).toString() } },
      { ...valid, design: { ...valid.design, netlistHash: "0x1234" } },
      { ...valid, signature: `0x${"11".repeat(64)}` },
      { ...valid, signature: `0x${"zz".repeat(65)}` },
      { ...valid, netlist: "0x" },
      { ...valid, netlist: "0x0" },
      { ...valid, netlist: `0x${"00".repeat(3001)}` },
      { design: valid.design, signature: valid.signature },
      [],
      null,
    ];
    for (const c of cases) expect(code(() => parseFreeTapeOut(c))).toBe("BAD_REQUEST");
  });
});

describe("readJsonBody", () => {
  const post = (body: BodyInit, headers: Record<string, string> = { "content-type": "application/json" }) =>
    new Request("https://relay.test/v1/free-tape-out", { method: "POST", body, headers });

  it("reads a body under the cap", async () => {
    expect(await readJsonBody(post(JSON.stringify(valid)))).toEqual(valid);
  });

  it("refuses a declared length over the cap before reading", async () => {
    const r = post("{}", { "content-type": "application/json", "content-length": String(MAX_BODY_BYTES + 1) });
    expect(await codeAsync(readJsonBody(r))).toBe("TOO_LARGE");
  });

  it("cuts off a streamed body with no length at the cap", async () => {
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1024;
        controller.enqueue(new Uint8Array(1024).fill(0x20));
        if (sent > 64 * 1024) controller.close();
      },
    });
    const r = post(stream);
    expect(r.headers.get("content-length")).toBeNull();
    expect(await codeAsync(readJsonBody(r))).toBe("TOO_LARGE");
    expect(sent).toBeLessThan(64 * 1024);
  });

  it("refuses a body that is not JSON, or not sent as JSON", async () => {
    expect(await codeAsync(readJsonBody(post("{not json")))).toBe("BAD_REQUEST");
    expect(await codeAsync(readJsonBody(post("{}", { "content-type": "text/plain" })))).toBe("BAD_REQUEST");
    expect(await codeAsync(readJsonBody(post(new Uint8Array([0x22, 0xff, 0x22]))))).toBe("BAD_REQUEST");
  });
});
