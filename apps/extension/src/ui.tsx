import "@fontsource-variable/familjen-grotesk";
import { createRoot } from "react-dom/client";
import browser from "webextension-polyfill";
import { createClient } from "../../../packages/browser-wallet/src/client";
import type { Response } from "../../../packages/browser-wallet/src/protocol";
import { App } from "../../../packages/browser-wallet/src/ui/App";
import { ConnectedSites } from "./connected-sites";
import { ServerAccess } from "./server-access";

export const send = createClient((request) => browser.runtime.sendMessage(request) as Promise<Response>);

export function mount() {
  createRoot(document.getElementById("wallet")!).render(
    <ServerAccess>
      <App send={send} settings={<ConnectedSites />} />
    </ServerAccess>,
  );
}
