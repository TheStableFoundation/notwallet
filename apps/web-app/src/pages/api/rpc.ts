import type { APIRoute } from "astro";
import { createLimiter, proxy, REQUESTS_PER_MINUTE } from "../../lib/rpc-proxy";

const allow = createLimiter(REQUESTS_PER_MINUTE);

// X-Real-IP is set by nginx; X-Forwarded-For can be supplied by the client.
export const POST: APIRoute = ({ request, clientAddress }) =>
  proxy(request, request.headers.get("x-real-ip") ?? clientAddress, allow);
