// The web wallet's keys live in this dedicated worker and go with the tab.

import initWasm, { Wallet } from "../../wasm/smbcloud_wallet_wasm.js";
import { createEngine } from "../engine";
import type { Request } from "../protocol";
import { httpRpc } from "../rpc";
import { indexedDbNetwork, indexedDbStorage } from "../storage";

const ready = initWasm().then(() =>
  createEngine({
    session: new Wallet(),
    storage: indexedDbStorage(),
    network: indexedDbNetwork(),
    rpc: { devnet: httpRpc("/api/rpc/devnet"), testnet: httpRpc("/api/rpc/testnet") },
  }),
);

// Registered before the module finishes loading, so no request is dropped.
self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    self.postMessage(await (await ready).handle(data));
  } catch {
    self.postMessage({
      id: data.id,
      ok: false,
      error: { code: "internal", message: "This browser could not start the wallet." },
    });
  }
};

setInterval(async () => (await ready).expire(), 30_000);
