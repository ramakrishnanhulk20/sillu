import { vi } from "vitest";

export type Handler = (url: string, request: Request) => Promise<Response> | Response;

/** Every outbound request a test made, by URL. */
export const calls: string[] = [];

/**
 * Replaces the global fetch for the Worker and its Durable Objects, which run in the test's isolate.
 * Each handler is matched by exact URL; anything else fails loudly, so no test reaches the network.
 */
export function routeFetch(routes: Record<string, Handler>): void {
  calls.length = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    calls.push(request.url);
    const handler = routes[request.url];
    if (handler === undefined) throw new TypeError(`unrouted fetch in test: ${request.url}`);
    return handler(request.url, request);
  });
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A handler that never answers until the request is aborted, to prove a timeout exists. */
export const hang: Handler = (_url, request) =>
  new Promise((_resolve, reject) => {
    request.signal.addEventListener("abort", () => reject(request.signal.reason ?? new DOMException("aborted", "AbortError")));
  });
