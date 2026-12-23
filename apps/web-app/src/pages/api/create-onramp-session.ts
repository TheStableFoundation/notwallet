import type { APIRoute } from "astro";
import { STRIPE_SECRET_KEY } from "astro:env/server";
import { isSolanaAddress } from "../../lib/solana";

const CURRENCIES = new Set(["sol", "usdc", "usdt"]);

const json = (status: number, body: Record<string, string>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

export const POST: APIRoute = async ({ request }) => {
  if (!STRIPE_SECRET_KEY) {
    console.error("STRIPE_SECRET_KEY is not configured");
    return json(503, { error: "Buying crypto is not available right now." });
  }

  const body = await request.json().catch(() => null);
  const wallet = body?.wallet_address;
  const currency = body?.destination_currency;
  if (!isSolanaAddress(wallet)) {
    return json(400, { error: "Enter a valid Solana wallet address." });
  }
  if (currency && !CURRENCIES.has(currency)) {
    return json(400, { error: "That currency is not supported." });
  }

  // Stripe's error bodies stay in the server log.
  const failed = json(502, { error: "Could not start the purchase. Try again." });
  try {
    const response = await fetch("https://api.stripe.com/v1/crypto/onramp_sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        "wallet_addresses[solana]": wallet,
        ...(currency && { destination_currency: currency }),
        destination_network: "solana",
      }),
    });
    if (!response.ok) {
      console.error("Stripe API error:", response.status, await response.text());
      return failed;
    }
    const session = await response.json();
    return json(200, { id: session.id, client_secret: session.client_secret });
  } catch (error) {
    console.error("Error creating onramp session:", error);
    return failed;
  }
};
