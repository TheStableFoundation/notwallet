// The wallet's only way to the network. The upstreams are Solana's public
// endpoints. Mainnet's refuses browsers, and every user shares this server's
// rate limit there.

export const UPSTREAMS = {
  devnet: "https://api.devnet.solana.com",
  testnet: "https://api.testnet.solana.com",
  mainnet: "https://api.mainnet-beta.solana.com",
} as const;
export type Network = keyof typeof UPSTREAMS;
export const REQUESTS_PER_MINUTE = 120;
/** A signed transaction is at most 1232 bytes, so requests stay small. */
export const MAX_BODY_BYTES = 16 * 1024;

const METHODS = new Set([
  "getBalance",
  "getAccountInfo",
  "getMultipleAccounts",
  "getTokenAccountsByOwner",
  "getLatestBlockhash",
  "isBlockhashValid",
  "getFeeForMessage",
  "getMinimumBalanceForRentExemption",
  "simulateTransaction",
  "sendTransaction",
  "getSignatureStatuses",
]);

export function createLimiter(limit: number, now: () => number = Date.now) {
  const windows = new Map<string, { start: number; count: number }>();
  return (key: string) => {
    const time = now();
    let window = windows.get(key);
    if (!window || time - window.start >= 60_000) {
      // Expired entries are swept so the map can't grow without bound.
      if (windows.size > 10_000) {
        for (const [k, w] of windows) if (time - w.start >= 60_000) windows.delete(k);
      }
      window = { start: time, count: 0 };
      windows.set(key, window);
    }
    return ++window.count <= limit;
  };
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const refuse = (status: number, message: string) =>
  reply(status, { jsonrpc: "2.0", id: null, error: { code: -32600, message } });

/** One limiter for every network, so switching doesn't raise a client's limit. */
const limit = createLimiter(REQUESTS_PER_MINUTE);

/** Answers an RPC route. `network` comes from the URL, so it is checked. */
export function route(request: Request, network: string, clientAddress: string) {
  if (!Object.hasOwn(UPSTREAMS, network)) return refuse(404, "Unknown network.");
  // X-Real-IP is set by nginx; X-Forwarded-For can be supplied by the client.
  return proxy(request, network as Network, request.headers.get("x-real-ip") ?? clientAddress, limit);
}

/** Forwards one allowed call. Addresses and bodies are never logged. */
export async function proxy(
  request: Request,
  network: Network,
  client: string,
  allow: (key: string) => boolean,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  if (!allow(client)) return refuse(429, "Too many requests. Wait a minute and try again.");
  // A JSON content type can't be sent cross-origin without a preflight.
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return refuse(415, "Send JSON.");
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return refuse(413, "Request too large.");

  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    return refuse(400, "Unreadable request.");
  }
  if (Array.isArray(body) || !METHODS.has(body?.method)) return refuse(403, "Method not allowed.");
  const params = body.params ?? [];
  if (!Array.isArray(params)) return refuse(400, "Unreadable request.");

  try {
    const upstream = await fetcher(UPSTREAMS[network], {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, method: body.method, params }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!upstream.ok) return refuse(502, "The network is busy. Try again.");
    return reply(200, await upstream.json());
  } catch {
    console.error("RPC upstream failed for", network, body.method);
    return refuse(502, "Could not reach the network. Try again.");
  }
}
