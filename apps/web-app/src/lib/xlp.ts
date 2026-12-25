// Balances from the XLP data API. Server side only: the key is secret.

/** Lookups one visitor may make a minute. Each one reads the chain and prices it. */
export const LOOKUPS_PER_MINUTE = 20;
const TIMEOUT_MS = 15_000;
const SHOWN = 50;

export type Holding = { mint: string; symbol: string | null; amount: string };
export type Wallet = {
  totalUsd: string;
  unpriced: number;
  holdings: Holding[];
  more: boolean;
};

type Token = { mint: string; symbol: string | null; amount: string; decimals: number };

/** Base units to a decimal string, without floating point. */
export function units(amount: string, decimals: number): string {
  const digits = BigInt(amount).toString().padStart(decimals + 1, "0");
  const point = digits.length - decimals;
  const fraction = digits.slice(point).replace(/0+$/, "");
  const whole = digits.slice(0, point).replace(/\B(?=(\d{3})+$)/g, ",");
  return fraction ? `${whole}.${fraction}` : whole;
}

/** Throws when the API fails, so a failure is never shown as an empty wallet. */
export async function readWallet(
  address: string,
  base: string,
  key: string,
  fetcher: typeof fetch = fetch,
): Promise<Wallet> {
  const get = async <T>(route: string): Promise<T> => {
    const response = await fetcher(`${base.replace(/\/+$/, "")}/data/v1/solana/wallets/${address}/${route}`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`The data API answered ${response.status}`);
    return response.json() as Promise<T>;
  };

  const [balance, tokens] = await Promise.all([
    get<{ total_usd: string; unpriced_holdings: number }>("balance"),
    get<{ data: Token[]; next_cursor: string | null }>(`tokens?limit=${SHOWN}`),
  ]);
  return {
    totalUsd: balance.total_usd,
    unpriced: balance.unpriced_holdings,
    holdings: tokens.data.map(({ mint, symbol, amount, decimals }) => ({
      mint,
      symbol,
      amount: units(amount, decimals),
    })),
    more: tokens.next_cursor !== null,
  };
}
