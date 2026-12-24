import { afterEach, describe, expect, it, vi } from "vitest";
import { createLimiter } from "./limiter";
import { createOnrampSession } from "./onramp";

const WALLET = "11111111111111111111111111111111";
// The fields of Stripe's session object that the route reads.
const SESSION = { id: "cos_1", client_secret: "cos_1_secret_x", redirect_url: "https://crypto.link.com?session_hash=x" };

const request = (body: unknown) =>
  new Request("http://localhost/api/create-onramp-session", { method: "POST", body: JSON.stringify(body) });

const stripe = (status: number, body: unknown) =>
  vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));

const options = (fetcher: ReturnType<typeof stripe>, client = "203.0.113.7") => ({
  secretKey: "sk_test_x",
  client,
  allow: () => true,
  fetcher: fetcher as unknown as typeof fetch,
});

const sent = (fetcher: ReturnType<typeof stripe>) =>
  Object.fromEntries(fetcher.mock.calls[0][1]!.body as URLSearchParams);

afterEach(() => vi.restoreAllMocks());

describe("createOnrampSession", () => {
  it("always sends a currency with the network, and the buyer's IP", async () => {
    const fetcher = stripe(200, SESSION);
    const response = await createOnrampSession(request({ wallet_address: WALLET }), options(fetcher));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(SESSION);
    expect(sent(fetcher)).toEqual({
      "wallet_addresses[solana]": WALLET,
      destination_currency: "sol",
      destination_network: "solana",
      customer_ip_address: "203.0.113.7",
    });
  });

  it("leaves out a loopback address", async () => {
    const fetcher = stripe(200, SESSION);
    await createOnrampSession(request({ wallet_address: WALLET }), options(fetcher, "127.0.0.1"));
    expect(sent(fetcher)).not.toHaveProperty("customer_ip_address");
  });

  it.each([
    [{ wallet_address: "nope" }],
    [{ wallet_address: WALLET, destination_currency: "usdc" }],
  ])("refuses %j without calling Stripe", async (body) => {
    const fetcher = stripe(200, SESSION);
    expect((await createOnrampSession(request(body), options(fetcher))).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("tells an unsupported buyer", async () => {
    const fetcher = stripe(400, { error: { code: "crypto_onramp_unsupported_country" } });
    const response = await createOnrampSession(request({ wallet_address: WALLET }), options(fetcher));
    expect(response.status).toBe(403);
  });

  it("keeps Stripe's message, the address and the IP out of the reply and the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = stripe(401, { error: { message: "Invalid API Key provided: sk_test_x" } });
    const response = await createOnrampSession(request({ wallet_address: WALLET }), options(fetcher));
    expect(response.status).toBe(502);
    const seen = (await response.text()) + JSON.stringify(log.mock.calls);
    for (const secret of ["sk_test_x", WALLET, "203.0.113.7"]) expect(seen).not.toContain(secret);
  });

  it("limits each client", async () => {
    const fetcher = stripe(200, SESSION);
    const allow = createLimiter(1, () => 0);
    const call = () => createOnrampSession(request({ wallet_address: WALLET }), { ...options(fetcher), allow });
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(429);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
