import { describe, expect, it, vi } from "vitest";
import { createLimiter, proxy, UPSTREAM } from "./rpc-proxy";

const request = (body: string, type = "application/json") =>
  new Request("https://app.notwallet.eu/api/rpc", {
    method: "POST",
    headers: { "Content-Type": type },
    body,
  });

const upstream = () =>
  vi.fn(async (_url: string, _init: RequestInit) => new Response('{"jsonrpc":"2.0","id":1,"result":5}'));

const run = (body: string, fetcher = upstream(), type?: string) =>
  proxy(request(body, type), "1.2.3.4", () => true, fetcher as unknown as typeof fetch);

describe("rpc proxy", () => {
  it("forwards an allowed method to devnet only", async () => {
    const fetcher = upstream();
    const response = await run('{"id":1,"method":"getBalance","params":["x"]}', fetcher);
    expect(response.status).toBe(200);
    expect(fetcher.mock.calls[0][0]).toBe(UPSTREAM);
    expect(UPSTREAM).toContain("devnet");
  });

  it("refuses everything else without calling upstream", async () => {
    const fetcher = upstream();
    for (const [body, type, status] of [
      ['{"method":"getGenesisHash"}', undefined, 403],
      ['{"method":"requestAirdrop"}', undefined, 403],
      ['[{"method":"getBalance"}]', undefined, 403],
      ["not json", undefined, 400],
      ['{"method":"getBalance","params":{}}', undefined, 400],
      ['{"method":"getBalance"}', "text/plain", 415],
      [`{"method":"getBalance","x":"${"a".repeat(20_000)}"}`, undefined, 413],
    ] as const) {
      expect((await run(body, fetcher, type)).status).toBe(status);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("limits each client per minute", () => {
    let now = 0;
    const allow = createLimiter(2, () => now);
    expect([allow("a"), allow("a"), allow("a"), allow("b")]).toEqual([true, true, false, true]);
    now = 60_000;
    expect(allow("a")).toBe(true);
  });
});
