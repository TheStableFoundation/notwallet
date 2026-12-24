// Owns the unlocked wallet. Pages of this extension send it protocol requests;
// nothing else is answered.

import browser, { type Runtime } from "webextension-polyfill";
import { createEngine } from "../../../packages/browser-wallet/src/engine";
import type { Request } from "../../../packages/browser-wallet/src/protocol";
import { httpRpc } from "../../../packages/browser-wallet/src/rpc";
import { extensionSessionKeys, extensionStorage } from "../../../packages/browser-wallet/src/storage";
import initWasm, { Wallet } from "../../../packages/browser-wallet/wasm/smbcloud_wallet_wasm.js";

const ready = initWasm().then(() =>
  createEngine({
    session: new Wallet(),
    storage: extensionStorage(browser.storage.local),
    sessionKeys: extensionSessionKeys(browser.storage.session),
    rpc: httpRpc(__RPC_URL__),
  }),
);

/** A content script shares the extension's id, so the URL has to be checked too. */
function fromOwnPage(sender: Runtime.MessageSender): boolean {
  return sender.id === browser.runtime.id && Boolean(sender.url?.startsWith(browser.runtime.getURL("")));
}

// Listeners are registered at the top level so a restarted worker gets events.
browser.runtime.onMessage.addListener((message: unknown, sender: Runtime.MessageSender) => {
  if (!fromOwnPage(sender)) return undefined;
  return ready.then((engine) => engine.handle(message as Request));
});

browser.alarms.create("auto-lock", { periodInMinutes: 1 });
browser.alarms.onAlarm.addListener(async () => (await ready).expire());
