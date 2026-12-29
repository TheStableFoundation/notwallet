// What websites may ask for. A site is identified by the origin the browser
// reports; connecting and every signature need the user's yes.

import browser from "webextension-polyfill";
import type { createEngine } from "../../../packages/browser-wallet/src/engine";
import { chainOf, networkOf } from "../../../packages/browser-wallet/src/standard";

type Engine = ReturnType<typeof createEngine>;

export type SiteRequest =
  | { method: "connect"; params: { silent?: boolean } }
  | { method: "disconnect"; params: {} }
  | {
      method: "signTransaction" | "signAndSendTransaction";
      params: { account: string; chain?: string; transaction: string };
    }
  | { method: "signMessage"; params: { account: string; message: string } };

type SigningRequest = Extract<SiteRequest, { method: "signTransaction" | "signAndSendTransaction" }>;

export type SiteReply = { result: any } | { error: string };

export type ApprovalMessage =
  | { approval: "get"; id: string }
  | { approval: "decide"; id: string; approved: boolean };

export type ApprovalDetails = { origin: string; request: SiteRequest } | null;

export const isSiteMessage = (m: any): m is { site: SiteRequest } => typeof m?.site?.method === "string";
export const isApprovalMessage = (m: any): m is ApprovalMessage => typeof m?.approval === "string";

const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;

export async function connectedSites(): Promise<Record<string, string>> {
  return ((await browser.storage.local.get("sites")).sites as Record<string, string>) ?? {};
}

export function createSites(engine: Engine) {
  let open: {
    id: string;
    origin: string;
    request: SiteRequest;
    windowId?: number;
    /** Set while an approved request runs: it can no longer be declined. */
    approved?: boolean;
    done: (reply: SiteReply) => void;
  } | null = null;
  let nextId = 0;

  async function run(command: string, args: object): Promise<any> {
    const response = await engine.handle({ v: 1, id: ++nextId, command, args });
    if (!response.ok) throw new Error(response.error.message);
    return response.result;
  }

  async function activeAddress(): Promise<string> {
    const { accounts, active } = await run("get_all_keypairs", {});
    return accounts.find((a: any) => a.id === active).pubkey;
  }

  /**
   * Fixes the network of a request that names none, so the window and the
   * signature can't disagree if the user switches in between.
   */
  async function onNetwork(request: SigningRequest): Promise<SigningRequest> {
    if (request.params.chain) return request;
    const { network } = await run("get_status", {});
    return { ...request, params: { ...request.params, chain: chainOf(network) } };
  }

  function finish(reply: SiteReply) {
    open?.done(reply);
    open = null;
  }

  /** Opens the approval window and waits for the answer. */
  async function ask(origin: string, request: SiteRequest): Promise<SiteReply> {
    // One window at a time, so a site can't bury the user in them.
    if (open) return { error: "NotWallet is already waiting for an answer." };
    const id = crypto.randomUUID();
    const reply = new Promise<SiteReply>((done) => {
      open = { id, origin, request, done };
    });
    try {
      const window = await browser.windows.create({
        url: browser.runtime.getURL(`approve.html?id=${id}`),
        type: "popup",
        width: 400,
        height: 660,
      });
      if (open) (open as { windowId?: number }).windowId = window.id;
    } catch {
      finish({ error: "NotWallet could not open its window." });
    }
    const timer = setTimeout(() => {
      if (open?.id === id && !open.approved) finish({ error: "The request timed out." });
    }, APPROVAL_TIMEOUT_MS);
    return reply.finally(() => clearTimeout(timer));
  }

  async function execute(origin: string, request: SiteRequest): Promise<any> {
    if (request.method === "connect") {
      const address = await activeAddress();
      await browser.storage.local.set({ sites: { ...(await connectedSites()), [origin]: address } });
      return { address };
    }
    if (request.method === "signMessage") {
      const { account, message } = request.params;
      if ((await activeAddress()) !== account) throw new Error("Switch to the account this site is connected to.");
      return run("sign_message", { message });
    }
    if (request.method === "disconnect") return {};
    const { account, transaction, chain } = request.params;
    // Checked again here, against the exact bytes that get signed.
    const { pending_id } = await run("prepare_site_transaction", {
      transaction,
      account,
      network: networkOf(chain ?? "") ?? undefined,
    });
    return run(request.method === "signTransaction" ? "sign_transaction" : "confirm_transaction", {
      pending_id,
    });
  }

  return {
    async request(origin: string, request: SiteRequest): Promise<SiteReply> {
      const sites = await connectedSites();
      const address = sites[origin];
      switch (request.method) {
        case "connect":
          if (address) return { result: { address } };
          if (request.params?.silent) return { result: {} };
          return ask(origin, request);
        case "disconnect": {
          delete sites[origin];
          await browser.storage.local.set({ sites });
          return { result: {} };
        }
        case "signTransaction":
        case "signAndSendTransaction":
        case "signMessage":
          if (!address || request.params?.account !== address) return { error: "Connect this site first." };
          if (request.method === "signMessage") return ask(origin, request);
          if (request.params.chain && !__NETWORKS__.some((n) => chainOf(n) === request.params.chain)) {
            return { error: "NotWallet doesn't work on that network." };
          }
          return ask(origin, await onNetwork(request));
        default:
          return { error: "Unknown request." };
      }
    },

    async approval(message: ApprovalMessage): Promise<ApprovalDetails | SiteReply> {
      if (!open || open.id !== message.id) return null;
      const { origin, request } = open;
      if (message.approval === "get") return { origin, request };
      if (open.approved) return { error: "This request is already being signed." };
      if (!message.approved) {
        finish({ error: "You declined the request." });
        return { result: {} };
      }
      const current = open;
      current.approved = true;
      try {
        const result = await execute(origin, request);
        finish({ result });
        return { result: {} };
      } catch (error) {
        current.approved = false;
        // The window stays open and shows why, so the user can fix it or close.
        return { error: (error as Error).message };
      }
    },

    closed(windowId: number) {
      if (open?.windowId === windowId && !open.approved) finish({ error: "You declined the request." });
    },

    forgetAll: () => browser.storage.local.remove("sites"),
  };
}
