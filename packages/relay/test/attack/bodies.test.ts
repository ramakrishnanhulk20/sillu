// Attacks through the request itself (R5): bodies that are too large, not JSON, not the three fields
// the relay takes, or that carry a value of the wrong type or outside its Solidity range, and
// requests on methods and paths the relay does not serve. Every test asserts a refusal with a fixed
// code and that nothing reached the chain. Run through the whole Worker against a stand-in for
// Privy and a fake chain. Does not cover limits Cloudflare itself puts on a request before the
// Worker sees it (header size, total body size), which only apply in production.
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Address } from "viem";
import type { RelayEnv } from "../../src/env";
import { privyJwksUrl } from "../../src/privy";
import { FakeChain, FAB } from "../helpers/chain";
import { json, routeFetch } from "../helpers/fetch";
import { fakePrivy, type FakePrivy } from "../helpers/privy";
import { freeBody, freeHeaders, newLearner, RELAY_URL, type FreeRequestOptions } from "../helpers/request";

const e = env as unknown as RelayEnv & { TEST_RELAY_ADDRESS: Address };
const self = (exports as unknown as { default: { fetch(request: Request): Promise<Response> } }).default;
const RPC = ["https://rpc.test.invalid/", "https://rpc2.test.invalid/"];
let privy: FakePrivy;
let chain: FakeChain;

beforeAll(async () => {
  privy = await fakePrivy("sillu-test-app");
});

beforeEach(() => {
  chain = new FakeChain(e.TEST_RELAY_ADDRESS);
  const rpc = (_u: string, r: Request) => chain.respond(r);
  routeFetch({ [privyJwksUrl(privy.appId)]: () => json(privy.jwks), [RPC[0]!]: rpc, [RPC[1]!]: rpc });
});

const opts = (o: Partial<FreeRequestOptions> = {}): FreeRequestOptions => ({ privy, learner: newLearner(), fab: FAB, ...o });

async function answer(request: Request): Promise<{ status: number; text: string }> {
  const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    const res = await self.fetch(request);
    return { status: res.status, text: await res.text() };
  } finally {
    spy.mockRestore();
  }
}

/** A valid, signed request, with its body replaced by whatever the attack sends. */
async function withBody(body: BodyInit, headers: Record<string, string> = {}): Promise<Request> {
  const o = opts();
  return new Request(RELAY_URL, { method: "POST", headers: { ...(await freeHeaders(o)), ...headers }, body });
}

function nothingReachedTheChain(): void {
  expect(chain.sent).toHaveLength(0);
  expect(chain.methods).not.toContain("eth_sendRawTransaction");
}

describe("a body that is too large", () => {
  it("is cut off at 8 KB however it arrives and whatever length it claims", async () => {
    const valid = await freeBody(opts());
    const big = JSON.stringify({ ...valid, pad: "x".repeat(20_000) });
    const bytes = new TextEncoder().encode(big);
    const stream = () =>
      new ReadableStream<Uint8Array>({
        start(c) {
          for (let i = 0; i < bytes.length; i += 512) c.enqueue(bytes.slice(i, i + 512));
          c.close();
        },
      });

    expect(await answer(await withBody(big))).toEqual({ status: 413, text: '{"error":"TOO_LARGE"}' });
    expect(await answer(await withBody(stream()))).toEqual({ status: 413, text: '{"error":"TOO_LARGE"}' });
    for (const claimed of ["100", "8192", "0"]) {
      const lying = await answer(await withBody(stream(), { "content-length": claimed }));
      expect(lying.status).not.toBe(200);
      expect([413, 400]).toContain(lying.status);
    }
    for (const claimed of ["-1", "1e3", "0x10", "8192, 8192", "99999999999"]) {
      const odd = await answer(await withBody(JSON.stringify(valid), { "content-length": claimed }));
      expect(odd.status).not.toBe(200);
    }
    nothingReachedTheChain();
  });

  it("is refused when it hides in one field: a netlist, a signature or a number longer than its type", async () => {
    const valid = await freeBody(opts());
    const design = valid.design as Record<string, unknown>;
    const bodies = [
      { ...valid, netlist: `0x${"00".repeat(3_001)}` },
      { ...valid, signature: `${valid.signature as string}00` },
      { ...valid, design: { ...design, nonce: "1".repeat(79) } },
      { ...valid, design: { ...design, netlistHash: `${design.netlistHash as string}00` } },
    ];
    for (const b of bodies) {
      expect(await answer(await withBody(JSON.stringify(b)))).toEqual({ status: 400, text: '{"error":"BAD_REQUEST"}' });
    }
    nothingReachedTheChain();
  });
});

describe("a body that is not the request the relay takes", () => {
  it("not JSON, not an object, cut short, nested without end, or in another encoding", async () => {
    const valid = JSON.stringify(await freeBody(opts()));
    const utf16 = new Uint8Array(valid.length * 2);
    for (let i = 0; i < valid.length; i++) utf16[i * 2] = valid.charCodeAt(i);
    const raw: BodyInit[] = [
      "",
      " ",
      "null",
      "[]",
      "42",
      '"design"',
      "{",
      valid.slice(0, -1),
      `${valid}${valid}`,
      `${"[".repeat(3_900)}${"]".repeat(3_900)}`,
      `${'{"a":'.repeat(1_100)}1${"}".repeat(1_100)}`,
      utf16,
      new Uint8Array([0xff, 0xfe, 0x7b, 0x7d]),
      new Uint8Array([0x7b, 0x22, 0xc3, 0x28, 0x22, 0x3a, 0x31, 0x7d]),
    ];
    for (const body of raw) {
      expect(await answer(await withBody(body))).toEqual({ status: 400, text: '{"error":"BAD_REQUEST"}' });
    }
    nothingReachedTheChain();
  });

  it("with a field too many, too few, doubled, or named to reach into the object's own workings", async () => {
    const o = opts();
    const valid = await freeBody(o);
    const text = JSON.stringify(valid);
    const design = JSON.stringify(valid.design);
    const headers = await freeHeaders(o);
    const send = (body: string) => answer(new Request(RELAY_URL, { method: "POST", headers, body }));

    const refusedBySchema = [
      JSON.stringify({ ...valid, extra: 1 }),
      JSON.stringify({ design: valid.design, signature: valid.signature }),
      JSON.stringify({ ...valid, design: { ...(valid.design as object), extra: 1 } }),
      `${text.slice(0, -1)},"__proto__":{"netlist":"0x00"}}`,
      `${text.slice(0, -1)},"constructor":{"prototype":{"netlist":"0x00"}}}`,
      text.replace('"design":{', '"design":{"__proto__":{"learner":"0x000000000000000000000000000000000000dEaD"},'),
      JSON.stringify([valid]),
      JSON.stringify({ request: valid }),
    ];
    for (const body of refusedBySchema) {
      expect(await send(body)).toEqual({ status: 400, text: '{"error":"BAD_REQUEST"}' });
    }

    // A doubled key: JSON keeps the last one, and the last one is not what was signed.
    const otherNetlist = `{"design":${design},"signature":"${valid.signature as string}","netlist":"${valid.netlist as string}","netlist":"0x00000002000003"}`;
    expect(await send(otherNetlist)).toEqual({ status: 403, text: '{"error":"BAD_SIGNATURE"}' });
    const otherLesson = `{"design":${design},"design":${design.replace('"lessonId":"1"', '"lessonId":"2"')},"signature":"${valid.signature as string}","netlist":"${valid.netlist as string}"}`;
    expect(await send(otherLesson)).toEqual({ status: 403, text: '{"error":"BAD_SIGNATURE"}' });
    nothingReachedTheChain();
  });

  it("with any value of the wrong type or outside its Solidity range", async () => {
    const o = opts();
    const valid = await freeBody(o);
    const design = valid.design as Record<string, unknown>;
    const headers = await freeHeaders(o);
    const badNumbers: unknown[] = [-1, 1.5, "1.0", "0x1", " 1", "1 ", "01", "+1", "１", "1e3", "", null, true, [1], { v: 1 }, 9_007_199_254_740_993, (2n ** 256n).toString()];
    const cases: Record<string, unknown>[] = [];
    for (const field of ["lessonId", "nonce", "deadline", "nIn", "nOut"]) {
      for (const v of badNumbers) cases.push({ ...valid, design: { ...design, [field]: v } });
    }
    for (const field of ["nIn", "nOut"]) {
      cases.push({ ...valid, design: { ...design, [field]: 4_294_967_296 } }, { ...valid, design: { ...design, [field]: "4294967296" } });
    }
    for (const v of ["0x", "0x0", "00", "0X00", 0, null, "0xzz", ["0x00"]]) cases.push({ ...valid, netlist: v });
    for (const v of ["0x", `0x${"11".repeat(64)}`, `0x${"11".repeat(66)}`, null, 7]) cases.push({ ...valid, signature: v });
    const address = design.learner as string;
    const wrongCase = address.slice(0, -1) + (address.at(-1) === address.at(-1)!.toUpperCase() ? address.at(-1)!.toLowerCase() : address.at(-1)!.toUpperCase());
    for (const v of ["0x1234", address.slice(2), `${address}00`, "learner.eth", null, 0, /[a-f]/i.test(address.at(-1)!) ? wrongCase : "0x1234"]) {
      cases.push({ ...valid, design: { ...design, learner: v } });
    }
    for (const v of ["0x", `0x${"22".repeat(31)}`, `0x${"22".repeat(33)}`, null]) cases.push({ ...valid, design: { ...design, netlistHash: v } });

    // Each case from its own client address: more than the per-address minute limit allows from one,
    // and that outer limit would otherwise answer before the schema this attack is aimed at.
    for (const [i, body] of cases.entries()) {
      const from = { ...headers, "cf-connecting-ip": `198.18.${100 + (i >> 8)}.${i & 255}` };
      const a = await answer(new Request(RELAY_URL, { method: "POST", headers: from, body: JSON.stringify(body) }));
      expect(a).toEqual({ status: 400, text: '{"error":"BAD_REQUEST"}' });
    }
    expect(cases.length).toBeGreaterThan(100);
    nothingReachedTheChain();
  });

  it("sent as anything but JSON", async () => {
    const valid = JSON.stringify(await freeBody(opts()));
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/jsonx", "text/json", "application/json-seq", "application/xml", ""]) {
      expect(await answer(await withBody(valid, { "content-type": type }))).toEqual({ status: 400, text: '{"error":"BAD_REQUEST"}' });
    }
    nothingReachedTheChain();
  });
});

describe("a request the relay does not serve", () => {
  it("on another method or a path that only looks like the route", async () => {
    const o = opts();
    const headers = await freeHeaders(o);
    const body = JSON.stringify(await freeBody(o));
    const base = "https://relay.test";
    const requests = [
      new Request(`${base}/v1/free-tape-out/`, { method: "POST", headers, body }),
      new Request(`${base}//v1/free-tape-out`, { method: "POST", headers, body }),
      new Request(`${base}/V1/FREE-TAPE-OUT`, { method: "POST", headers, body }),
      new Request(`${base}/v1/free-tape-out%2f`, { method: "POST", headers, body }),
      new Request(`${base}/v1/free-tape-out;x`, { method: "POST", headers, body }),
      new Request(`${base}/v1/free-tape-out`, { method: "PUT", headers, body }),
      new Request(`${base}/v1/free-tape-out`, { method: "PATCH", headers, body }),
      new Request(`${base}/v1/free-tape-out`, { method: "DELETE", headers }),
      new Request(`${base}/v1/free-tape-out`, { method: "GET", headers }),
      new Request(`${base}/v1/health`, { method: "POST", headers, body }),
      new Request(`${base}/v1/sender`, { method: "POST", headers, body }),
      new Request(`${base}/v1/rate-limiter`, { method: "POST", headers, body }),
      new Request(`${base}/.env`),
      new Request(`${base}/.dev.vars`),
      new Request(`${base}/v1/unknown`, { method: "OPTIONS", headers: { origin: "https://sillu.test" } }),
    ];
    for (const r of requests) {
      expect(await answer(r)).toEqual({ status: 404, text: '{"error":"NOT_FOUND"}' });
    }
    nothingReachedTheChain();
  });
});
