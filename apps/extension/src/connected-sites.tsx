import { useEffect, useState } from "react";
import browser from "webextension-polyfill";
import { connectedSites } from "./sites";

export function ConnectedSites() {
  const [sites, setSites] = useState<string[]>([]);
  useEffect(() => {
    connectedSites().then((all) => setSites(Object.keys(all)));
  }, []);
  const remove = async (origin: string) => {
    const { [origin]: _, ...rest } = await connectedSites();
    await browser.storage.local.set({ sites: rest });
    setSites(Object.keys(rest));
  };
  return (
    <>
      <h2>Connected sites</h2>
      {sites.length === 0 && <p>No site is connected.</p>}
      {sites.map((origin) => (
        <p key={origin} className="nw-address">
          {origin}{" "}
          <button className="nw-link" onClick={() => remove(origin)}>
            Disconnect
          </button>
        </p>
      ))}
    </>
  );
}
