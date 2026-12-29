// Safari lets the user withhold a host permission the manifest asks for. Without
// it every request to the server fails, so ask before showing the wallet.
// Chrome and Firefox grant it at install.

import { type ReactNode, useEffect, useState } from "react";
import browser from "webextension-polyfill";
import "../../../packages/browser-wallet/src/ui/wallet.css";

const { protocol, hostname } = new URL(__RPC_URLS__.devnet);
const server = { origins: [`${protocol}//${hostname}/*`] };

export function ServerAccess({ children }: { children: ReactNode }) {
  const [granted, setGranted] = useState<boolean | null>(null);

  useEffect(() => {
    const check = () => browser.permissions.contains(server).then(setGranted, () => setGranted(false));
    check();
    // The user can also grant it in the browser's own settings.
    browser.permissions.onAdded?.addListener(check);
    return () => browser.permissions.onAdded?.removeListener(check);
  }, []);

  if (granted === null) return null;
  if (granted) return <>{children}</>;
  return (
    <div className="nw">
      <header>
        <span className="nw-brand">NotWallet</span>
        <span className="nw-badge">{__NETWORKS__.includes("mainnet") ? "Beta" : "Test networks"}</span>
      </header>
      <main>
        <h1>Allow access to {hostname}</h1>
        <p>NotWallet reads balances and sends transactions through its own server. It can't work without this.</p>
        <button onClick={() => browser.permissions.request(server).then(setGranted)}>Allow access</button>
      </main>
    </div>
  );
}
