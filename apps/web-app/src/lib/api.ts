import { isIP } from "node:net";

export const json = (status: number, body: Record<string, string>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

/** The buyer's IP, or undefined when it is missing or only says "this machine". */
export function publicIp(address: string): string | undefined {
  const ip = address.trim();
  if (!isIP(ip) || ip === "::1" || ip.startsWith("127.")) return undefined;
  return ip;
}
