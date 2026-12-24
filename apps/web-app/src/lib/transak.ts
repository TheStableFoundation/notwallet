import { json, publicIp } from "./api";
import { isSolanaAddress } from "./solana";

export const SESSIONS_PER_MINUTE = 10;

/** Must match the partner fee set in Transak's dashboard, which has no API for it. */
export const PARTNER_FEE_PERCENT = 1;
export const FEES_URL = "https://support.transak.com/en/articles/7845942-how-does-transak-calculate-prices-and-fees";

const REFERRER_DOMAIN = "app.notwallet.eu";

const HOSTS = {
  staging: { token: "https://api-stg.transak.com", widget: "https://api-gateway-stg.transak.com" },
  production: { token: "https://api.transak.com", widget: "https://api-gateway.transak.com" },
};

export interface TransakConfig {
  apiKey: string;
  apiSecret: string;
  environment: keyof typeof HOSTS;
}

/** Transak is off unless both keys are set. Staging unless told otherwise. */
export function transakConfig(env: {
  apiKey?: string;
  apiSecret?: string;
  environment?: string;
}): TransakConfig | undefined {
  const { apiKey, apiSecret } = env;
  if (!apiKey || !apiSecret) return undefined;
  return { apiKey, apiSecret, environment: env.environment === "production" ? "production" : "staging" };
}

class TransakError extends Error {
  constructor(
    step: string,
    readonly status: number,
  ) {
    super(`Transak ${step} failed with status ${status}`);
  }
}

export function createTransak(config: TransakConfig, fetcher: typeof fetch = fetch, now: () => number = Date.now) {
  const hosts = HOSTS[config.environment];
  // Asking for a new token cancels the previous one, so one is shared until it expires.
  let cached: Promise<{ accessToken: string; expiresAt: number }> | undefined;

  async function requestToken() {
    const response = await fetcher(`${hosts.token}/partners/api/v2/refresh-token`, {
      method: "POST",
      headers: {
        "api-secret": config.apiSecret,
        "x-api-key": config.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ apiKey: config.apiKey }),
    });
    if (!response.ok) throw new TransakError("token request", response.status);
    const { data } = await response.json();
    return data as { accessToken: string; expiresAt: number };
  }

  async function accessToken() {
    const current = cached;
    // expiresAt is in seconds. Renew a minute early.
    if (current && (await current).expiresAt * 1000 - 60_000 > now()) return (await current).accessToken;
    if (cached === current) {
      cached = requestToken().catch((error) => {
        cached = undefined;
        throw error;
      });
    }
    return (await cached!).accessToken;
  }

  /** A link that works once, for 5 minutes, and sends SOL to this address only. */
  async function widgetUrl(walletAddress: string, userIp: string, retried = false): Promise<string> {
    const token = await accessToken();
    const response = await fetcher(`${hosts.widget}/api/v2/auth/session`, {
      method: "POST",
      headers: {
        "access-token": token,
        "x-api-key": config.apiKey,
        "x-user-ip": userIp,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        widgetParams: {
          apiKey: config.apiKey,
          referrerDomain: REFERRER_DOMAIN,
          cryptoCurrencyCode: "SOL",
          network: "solana",
          walletAddress,
          disableWalletAddressForm: true,
        },
      }),
    });
    // Another process may have replaced the token.
    if (response.status === 401 && !retried) {
      cached = undefined;
      return widgetUrl(walletAddress, userIp, true);
    }
    if (!response.ok) throw new TransakError("session request", response.status);
    const { data } = await response.json();
    return data.widgetUrl;
  }

  return { widgetUrl };
}

interface Options {
  transak: ReturnType<typeof createTransak> | undefined;
  client: string;
  allow: (key: string) => boolean;
}

export async function createTransakSession(request: Request, { transak, client, allow }: Options): Promise<Response> {
  if (!transak) return json(503, { error: "Buying through Transak is not available right now." });
  if (!allow(client)) return json(429, { error: "Too many requests. Wait a minute and try again." });
  // A JSON content type can't be sent cross-origin without a preflight.
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return json(415, { error: "Send JSON." });
  }

  const wallet = (await request.json().catch(() => null))?.wallet_address;
  if (!isSolanaAddress(wallet)) return json(400, { error: "Enter a valid Solana wallet address." });

  try {
    // Transak requires the buyer's IP; a local run has only its own.
    return json(200, { redirect_url: await transak.widgetUrl(wallet, publicIp(client) ?? client) });
  } catch (error) {
    console.error(error instanceof TransakError ? error.message : "Transak request failed");
    return json(502, { error: "Could not start the purchase. Try again." });
  }
}
