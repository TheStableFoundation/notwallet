import { afterEach, describe, expect, it, vi } from "vitest";
import { createTransak, createTransakSession, transakConfig } from "./transak";

const WALLET = "11111111111111111111111111111111";
const CONFIG = { apiKey: "key_1", apiSecret: "secret_1", environment: "staging" as const };
const WIDGET = "https://global-stg.transak.com?apiKey=key_1&sessionId=s1";

// Response shapes as Transak's API docs give them.
const token = (accessToken: string, expiresAt: number) => Response.json({ data: { accessToken, expiresAt } });
const widget = () => Response.json({ data: { widgetUrl: WIDGET } });

/** Answers each call with the next response. */
const api = (...responses: Response[]) =>
  vi.fn(async (_url: unknown, _init?: RequestInit) => responses.shift()!);

const calls = (fetcher: ReturnType<typeof api>) => fetcher.mock.calls.map(([url]) => String(url));
const asFetch = (fetcher: ReturnType<typeof api>) => fetcher as unknown as typeof fetch;

const request = (body: unknown, type = "application/json") =>
  new Request("http://localhost/api/create-transak-session", {
    method: "POST",
    headers: { "Content-Type": type },
    body: JSON.stringify(body),
  });

afterEach(() => vi.restoreAllMocks());

describe("transakConfig", () => {
  it("is off without both keys, and staging unless production is named", () => {
    expect(transakConfig({})).toBeUndefined();
    expect(transakConfig({ apiKey: "a" })).toBeUndefined();
    expect(transakConfig({ apiKey: "a", apiSecret: "b" })?.environment).toBe("staging");
    expect(transakConfig({ apiKey: "a", apiSecret: "b", environment: "production" })?.environment).toBe("production");
  });
});

describe("createTransak", () => {
  it("locks SOL on Solana to the buyer's address", async () => {
    const fetcher = api(token("t1", 1000), widget());
    expect(await createTransak(CONFIG, asFetch(fetcher), () => 0).widgetUrl(WALLET, "203.0.113.7")).toBe(WIDGET);
    expect(calls(fetcher)).toEqual([
      "https://api-stg.transak.com/partners/api/v2/refresh-token",
      "https://api-gateway-stg.transak.com/api/v2/auth/session",
    ]);
    const [, init] = fetcher.mock.calls[1];
    expect(init!.headers).toMatchObject({ "access-token": "t1", "x-user-ip": "203.0.113.7" });
    expect(JSON.parse(init!.body as string).widgetParams).toMatchObject({
      cryptoCurrencyCode: "SOL",
      network: "solana",
      walletAddress: WALLET,
      disableWalletAddressForm: true,
    });
    expect(init!.body).not.toContain("secret_1");
  });

  it("reuses the token until it expires, also for calls at the same time", async () => {
    let time = 0;
    const fetcher = api(token("t1", 1000), widget(), widget(), token("t2", 5000), widget());
    const transak = createTransak(CONFIG, asFetch(fetcher), () => time);
    await Promise.all([transak.widgetUrl(WALLET, "a"), transak.widgetUrl(WALLET, "b")]);
    expect(calls(fetcher).filter((url) => url.endsWith("refresh-token"))).toHaveLength(1);
    time = 1_000_000;
    await transak.widgetUrl(WALLET, "c");
    expect(fetcher.mock.calls[4][1]!.headers).toMatchObject({ "access-token": "t2" });
  });

  it("fetches a new token once when Transak refuses the old one", async () => {
    const fetcher = api(token("t1", 1000), new Response(null, { status: 401 }), token("t2", 1000), widget());
    expect(await createTransak(CONFIG, asFetch(fetcher), () => 0).widgetUrl(WALLET, "a")).toBe(WIDGET);
  });
});

describe("createTransakSession", () => {
  const options = (fetcher: ReturnType<typeof api>) => ({
    transak: createTransak(CONFIG, asFetch(fetcher)),
    client: "203.0.113.7",
    allow: () => true,
  });

  it("is unavailable without keys", async () => {
    const response = await createTransakSession(request({ wallet_address: WALLET }), {
      ...options(api()),
      transak: undefined,
    });
    expect(response.status).toBe(503);
  });

  it.each([
    [request({ wallet_address: "nope" }), 400],
    [request({ wallet_address: WALLET }, "text/plain"), 415],
  ])("refuses a bad request without calling Transak", async (bad, status) => {
    const fetcher = api();
    expect((await createTransakSession(bad, options(fetcher))).status).toBe(status);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps keys, address and IP out of the reply and the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = api(new Response("bad secret_1", { status: 403 }));
    const response = await createTransakSession(request({ wallet_address: WALLET }), options(fetcher));
    expect(response.status).toBe(502);
    const seen = (await response.text()) + JSON.stringify(log.mock.calls);
    for (const secret of ["secret_1", "key_1", WALLET, "203.0.113.7"]) expect(seen).not.toContain(secret);
  });
});
