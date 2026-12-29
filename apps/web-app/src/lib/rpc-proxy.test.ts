import { describe, expect, it, vi } from "vitest";
import { createLimiter, proxy, REQUESTS_PER_MINUTE, route, UPSTREAMS, type Network } from "./rpc-proxy";

const request = (body: string, type = "application/json") =>
  new Request("https://app.notwallet.eu/api/rpc", {
    method: "POST",
    headers: { "Content-Type": type },
    body,
  });

const upstream = () =>
  vi.fn(async (_url: string, _init: RequestInit) => new Response('{"jsonrpc":"2.0","id":1,"result":5}'));

const run = (body: string, fetcher = upstream(), type?: string, network: Network = "devnet") =>
  proxy(request(body, type), network, "1.2.3.4", () => true, fetcher as unknown as typeof fetch);

describe("rpc proxy", () => {
  it("forwards an allowed method to the named test network", async () => {
    for (const network of ["devnet", "testnet"] as const) {
      const fetcher = upstream();
      const response = await run('{"id":1,"method":"getBalance","params":["x"]}', fetcher, undefined, network);
      expect(response.status).toBe(200);
      expect(fetcher.mock.calls[0][0]).toBe(`https://api.${network}.solana.com`);
    }
  });

  it("forwards mainnet to Solana's public endpoint", async () => {
    const fetcher = upstream();
    await run('{"id":1,"method":"getBalance","params":["x"]}', fetcher, undefined, "mainnet");
    expect(fetcher.mock.calls[0][0]).toBe("https://api.mainnet-beta.solana.com");
    expect(Object.keys(UPSTREAMS)).toEqual(["devnet", "testnet", "mainnet"]);
  });

  it("answers 404 for any other network", async () => {
    for (const network of ["mainnet-beta", "localnet", "toString", ""]) {
      expect((await route(request('{"method":"getBalance"}'), network, "1.2.3.4")).status).toBe(404);
    }
  });

  it("shares one limit between the networks", async () => {
    // Refused before any upstream call, so nothing leaves the test.
    const call = (network: string) => route(request('{"method":"getGenesisHash"}'), network, "5.6.7.8");
    for (let i = 0; i < REQUESTS_PER_MINUTE; i++) expect((await call("devnet")).status).toBe(403);
    expect((await call("testnet")).status).toBe(429);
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
