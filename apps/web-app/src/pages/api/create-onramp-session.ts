import type { APIRoute } from "astro";
import { STRIPE_SECRET_KEY } from "astro:env/server";
import { createLimiter } from "../../lib/limiter";
import { createOnrampSession, SESSIONS_PER_MINUTE } from "../../lib/onramp";

const allow = createLimiter(SESSIONS_PER_MINUTE);

// X-Real-IP is set by nginx; X-Forwarded-For can be supplied by the client.
export const POST: APIRoute = ({ request, clientAddress }) =>
  createOnrampSession(request, {
    secretKey: STRIPE_SECRET_KEY,
    client: request.headers.get("x-real-ip") ?? clientAddress,
    allow,
  });
