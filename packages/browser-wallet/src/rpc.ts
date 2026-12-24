/** JSON-RPC through our server, which holds the upstream and the allowlist. */
export type Rpc = <T = any>(method: string, params?: unknown[]) => Promise<T>;

export class RpcError extends Error {}

export function httpRpc(url: string, fetcher: typeof fetch = fetch): Rpc {
  return async (method, params = []) => {
    let body: any;
    try {
      const response = await fetcher(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      body = await response.json();
    } catch {
      throw new RpcError("Could not reach the network. Check your connection and try again.");
    }
    if (body.error) throw new RpcError(body.error.message ?? "The network refused the request.");
    return body.result;
  };
}
