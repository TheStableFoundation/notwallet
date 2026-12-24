import type { APIRoute } from "astro";
import { TRANSAK_API_KEY, TRANSAK_API_SECRET, TRANSAK_ENVIRONMENT } from "astro:env/server";
import { createLimiter } from "../../lib/limiter";
import { createTransak, createTransakSession, SESSIONS_PER_MINUTE, transakConfig } from "../../lib/transak";

const allow = createLimiter(SESSIONS_PER_MINUTE);
const config = transakConfig({
  apiKey: TRANSAK_API_KEY,
  apiSecret: TRANSAK_API_SECRET,
  environment: TRANSAK_ENVIRONMENT,
});
// One per process, so the access token is reused.
const transak = config && createTransak(config);

export const POST: APIRoute = ({ request, clientAddress }) =>
  createTransakSession(request, {
    transak,
    client: request.headers.get("x-real-ip") ?? clientAddress,
    allow,
  });
