// The wallet's only way to the network. The upstream is fixed to devnet until
// the mainnet gate in .agents/specs/browser-wallet/spec.md is met.

export const UPSTREAM = "https://api.devnet.solana.com";
export const REQUESTS_PER_MINUTE = 120;
/** A signed transaction is at most 1232 bytes, so requests stay small. */
export const MAX_BODY_BYTES = 16 * 1024;

const METHODS = new Set([
  "getBalance",
  "getAccountInfo",
  "getMultipleAccounts",
  "getTokenAccountsByOwner",
  "getLatestBlockhash",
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

/** Forwards one allowed call. Addresses and bodies are never logged. */
export async function proxy(
  request: Request,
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
    const upstream = await fetcher(UPSTREAM, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, method: body.method, params }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!upstream.ok) return refuse(502, "The network is busy. Try again.");
    return reply(200, await upstream.json());
  } catch {
    console.error("RPC upstream failed for", body.method);
    return refuse(502, "Could not reach the network. Try again.");
  }
}
