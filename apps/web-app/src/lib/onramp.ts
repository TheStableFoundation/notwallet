import { json, publicIp } from "./api";
import { isSolanaAddress } from "./solana";

export const SESSIONS_PER_MINUTE = 10;

// SOL only: Stripe does not sell Solana USDC in the EU, and its hosted onramp
// page does not list USDT. Stripe needs the currency and network together.
const CURRENCY = "sol";
const NETWORK = "solana";

const UNSUPPORTED = new Set(["crypto_onramp_unsupported_country", "crypto_onramp_unsupportable_customer"]);

interface Options {
  secretKey: string | undefined;
  client: string;
  allow: (key: string) => boolean;
  fetcher?: typeof fetch;
}

/** Creates a Stripe onramp session. Addresses and IPs are never logged. */
export async function createOnrampSession(
  request: Request,
  { secretKey, client, allow, fetcher = fetch }: Options,
): Promise<Response> {
  if (!secretKey) {
    console.error("STRIPE_SECRET_KEY is not configured");
    return json(503, { error: "Buying crypto is not available right now." });
  }
  if (!allow(client)) return json(429, { error: "Too many requests. Wait a minute and try again." });

  const body = await request.json().catch(() => null);
  const wallet = body?.wallet_address;
  const currency = body?.destination_currency || CURRENCY;
  if (!isSolanaAddress(wallet)) {
    return json(400, { error: "Enter a valid Solana wallet address." });
  }
  if (currency !== CURRENCY) {
    return json(400, { error: "That currency is not supported." });
  }

  // Stripe's error bodies stay in the server log.
  const failed = json(502, { error: "Could not start the purchase. Try again." });
  const ip = publicIp(client);
  try {
    const response = await fetcher("https://api.stripe.com/v1/crypto/onramp_sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        "wallet_addresses[solana]": wallet,
        destination_currency: currency,
        destination_network: NETWORK,
        // Lets Stripe refuse an unsupported country before the buyer leaves.
        ...(ip && { customer_ip_address: ip }),
      }),
    });
    if (!response.ok) {
      const code = (await response.json().catch(() => null))?.error?.code;
      if (UNSUPPORTED.has(code)) {
        return json(403, { error: "Stripe does not sell crypto to buyers in your country or situation." });
      }
      console.error("Stripe API error:", response.status, code ?? "no code");
      return failed;
    }
    const session = await response.json();
    // The app embeds Stripe with client_secret; this site redirects to redirect_url.
    return json(200, {
      id: session.id,
      client_secret: session.client_secret,
      redirect_url: session.redirect_url,
    });
  } catch (error) {
    console.error("Error creating onramp session:", error instanceof Error ? error.message : "unknown");
    return failed;
  }
}
