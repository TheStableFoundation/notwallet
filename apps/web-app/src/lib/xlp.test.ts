import { describe, expect, it, vi } from "vitest";
import { readWallet, units } from "./xlp";

describe("units", () => {
  it("places the decimal point exactly", () => {
    expect(units("1500000000", 9)).toBe("1.5");
    expect(units("1", 9)).toBe("0.000000001");
    expect(units("18446744073709551615", 6)).toBe("18,446,744,073,709.551615");
    expect(units("42", 0)).toBe("42");
  });
});

describe("readWallet", () => {
  const answer = (url: string) =>
    url.endsWith("/balance")
      ? { total_usd: "7.00", unpriced_holdings: 1 }
      : { data: [{ mint: "m", symbol: null, amount: "25", decimals: 1 }], next_cursor: "m" };

  it("sends the key as a Bearer header and reads both routes", async () => {
    const fetcher = vi.fn(async (url: any) => Response.json(answer(String(url))));
    const wallet = await readWallet("abc", "https://api.test/", "ndx_live_x", fetcher as typeof fetch);
    expect(wallet).toEqual({
      totalUsd: "7.00",
      unpriced: 1,
      holdings: [{ mint: "m", symbol: null, amount: "2.5" }],
      more: true,
    });
    expect(fetcher).toHaveBeenCalledWith(
      "https://api.test/data/v1/solana/wallets/abc/balance",
      expect.objectContaining({ headers: { Authorization: "Bearer ndx_live_x" } }),
    );
  });

  it("throws on a failed request instead of showing an empty wallet", async () => {
    const fetcher = vi.fn(async () => new Response("", { status: 502 }));
    await expect(readWallet("abc", "https://api.test", "k", fetcher as typeof fetch)).rejects.toThrow("502");
  });
});
