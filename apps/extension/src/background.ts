// Owns the unlocked wallet. Pages of this extension send it protocol requests;
// nothing else is answered.

import browser, { type Runtime } from "webextension-polyfill";
import { createEngine } from "../../../packages/browser-wallet/src/engine";
import type { Request } from "../../../packages/browser-wallet/src/protocol";
import { createSites, isApprovalMessage, isSiteMessage } from "./sites";
import { httpRpc } from "../../../packages/browser-wallet/src/rpc";
import { extensionNetwork, extensionSessionKeys, extensionStorage } from "../../../packages/browser-wallet/src/storage";
import initWasm, { Wallet } from "../../../packages/browser-wallet/wasm/smbcloud_wallet_wasm.js";

const ready = initWasm().then(() =>
  createEngine({
    session: new Wallet(),
    storage: extensionStorage(browser.storage.local),
    sessionKeys: extensionSessionKeys(browser.storage.session),
    network: extensionNetwork(browser.storage.local),
    rpc: {
      devnet: httpRpc(__RPC_URLS__.devnet),
      testnet: httpRpc(__RPC_URLS__.testnet),
      mainnet: __RPC_URLS__.mainnet ? httpRpc(__RPC_URLS__.mainnet) : undefined,
    },
  }),
);

const sites = ready.then(createSites);

/** A content script shares the extension's id, so the URL has to be checked too. */
function fromOwnPage(sender: Runtime.MessageSender): boolean {
  return sender.id === browser.runtime.id && Boolean(sender.url?.startsWith(browser.runtime.getURL("")));
}

// Listeners are registered at the top level so a restarted worker gets events.
browser.runtime.onMessage.addListener((message: unknown, sender: Runtime.MessageSender) => {
  if (sender.id !== browser.runtime.id) return undefined;
  if (!fromOwnPage(sender)) {
    // A content script. The browser, not the page, says which site it is.
    if (!isSiteMessage(message) || sender.frameId !== 0 || !sender.url) return undefined;
    const origin = new URL(sender.url).origin;
    return sites.then((s) => s.request(origin, message.site));
  }
  if (isApprovalMessage(message)) return sites.then((s) => s.approval(message));
  return ready.then(async (engine) => {
    const request = message as Request;
    const response = await engine.handle(request);
    if (request.command === "destroy_all_wallets" && response.ok) await (await sites).forgetAll();
    return response;
  });
});

browser.windows.onRemoved.addListener(async (id) => (await sites).closed(id));

browser.alarms.create("auto-lock", { periodInMinutes: 1 });
browser.alarms.onAlarm.addListener(async () => (await ready).expire());
