// Carries messages between the page's provider and the background worker.

import browser from "webextension-polyfill";

window.addEventListener("message", async (event) => {
  if (event.source !== window || event.data?.notwallet !== "request") return;
  const { id, method, params } = event.data;
  let reply: unknown;
  try {
    reply = await browser.runtime.sendMessage({ site: { method, params } });
  } catch {
    reply = { error: "NotWallet did not answer. Try again." };
  }
  window.postMessage({ notwallet: "response", id, reply }, window.location.origin);
});
