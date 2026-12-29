// The window that asks the user. Everything shown about a transaction comes
// from Rust reading the bytes, never from the site.

import "@fontsource-variable/familjen-grotesk";
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import browser from "webextension-polyfill";
import { fromUnits } from "../../../packages/browser-wallet/src/amount";
import { fromBase64 } from "../../../packages/browser-wallet/src/base58";
import type { Network, PreparedSite, SiteAction, Status } from "../../../packages/browser-wallet/src/protocol";
import { networkOf } from "../../../packages/browser-wallet/src/standard";
import { badgeClass, ErrorText, message, networkLabel, Password, useAction } from "../../../packages/browser-wallet/src/ui/App";
import "../../../packages/browser-wallet/src/ui/wallet.css";
import "./wallet.css";
import { ServerAccess } from "./server-access";
import type { ApprovalDetails, SiteReply } from "./sites";
import { send } from "./ui";

const id = new URLSearchParams(location.search).get("id") ?? "";

function text(base64: string): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(fromBase64(base64));
  } catch {
    return null;
  }
}

function ActionRow({ action }: { action: SiteAction }) {
  if (action.kind === "sol") {
    return (
      <>
        <dt>Send {fromUnits(action.amount, 9)} SOL to</dt>
        <dd className="nw-address">{action.to}</dd>
      </>
    );
  }
  if (action.kind === "token") {
    return (
      <>
        <dt>Send {fromUnits(action.amount, action.decimals)} of token</dt>
        <dd className="nw-address">{action.mint}</dd>
        <dt>Into token account</dt>
        <dd className="nw-address">{action.to_account}</dd>
      </>
    );
  }
  return (
    <>
      <dt>Open a token account for</dt>
      <dd className="nw-address">{action.owner}</dd>
    </>
  );
}

function Approve() {
  const [details, setDetails] = useState<ApprovalDetails>(null);
  const [status, setStatus] = useState<Status["status"] | null>(null);
  const [transaction, setTransaction] = useState<PreparedSite | null>(null);
  const [chosen, setChosen] = useState<Network | null>(null);
  const [password, setPassword] = useState("");
  const { busy, error, run, setError } = useAction();

  const load = useCallback(async () => {
    const found = (await browser.runtime.sendMessage({ approval: "get", id })) as ApprovalDetails;
    if (!found) return window.close();
    setDetails(found);
    const { status, network } = await send("get_status", {});
    setStatus(status);
    setChosen(network);
    const { request } = found;
    if (status === "unlocked" && "transaction" in request.params) {
      const { transaction, account, chain } = request.params;
      try {
        const network = networkOf(chain ?? "") ?? undefined;
        setTransaction(await send("prepare_site_transaction", { transaction, account, network }));
      } catch (e) {
        setError(message(e));
      }
    }
  }, [setError]);

  useEffect(() => {
    load();
  }, [load]);

  const decide = (approved: boolean) =>
    run(async () => {
      const reply = (await browser.runtime.sendMessage({ approval: "decide", id, approved })) as SiteReply | null;
      if (reply && "error" in reply) return setError(reply.error);
      window.close();
    });

  if (!details) return <p>Loading…</p>;
  const { origin, request } = details;
  const signing = request.method === "signTransaction" || request.method === "signAndSendTransaction";
  // What this request names, or else the wallet's own choice.
  const network = ("chain" in request.params && networkOf(request.params.chain ?? "")) || chosen;
  const readable = request.method === "signMessage" ? text(request.params.message) : "";
  // Nothing is approved that could not be shown.
  const shown = request.method === "connect" || (signing ? Boolean(transaction) : readable !== null);

  return (
    <div className="nw">
      <header>
        <span className="nw-brand">NotWallet</span>
        {network && <span className={badgeClass(network)}>{networkLabel(network)}</span>}
      </header>
      <main>
        <p className="nw-address">{origin}</p>
        {status === "empty" && <p>Set up your wallet first, then ask the site to connect again.</p>}
        {status === "locked" && (
          <>
            <h1>Unlock to answer</h1>
            <Password label="Password" value={password} onChange={setPassword} autoComplete="current-password" />
            <button
              disabled={busy || !password}
              onClick={() =>
                run(async () => {
                  await send("unlock", { password });
                  await load();
                })
              }
            >
              Unlock
            </button>
          </>
        )}
        {status === "unlocked" && request.method === "connect" && (
          <>
            <h1>Connect to this site?</h1>
            <p>It will see your address and balance. It can ask you to sign, and you decide each time.</p>
          </>
        )}
        {status === "unlocked" && request.method === "signMessage" && (
          <>
            <h1>Sign this message?</h1>
            {readable === null ? (
              <p>This message isn't readable text, so NotWallet won't sign it.</p>
            ) : (
              <pre className="nw-message">{readable}</pre>
            )}
          </>
        )}
        {status === "unlocked" && signing && (
          <>
            <h1>{request.method === "signTransaction" ? "Sign this transaction?" : "Send this transaction?"}</h1>
            {network === "mainnet" && (
              <p>
                <strong>This is real money on mainnet.</strong>
              </p>
            )}
            {transaction && (
              <dl>
                {transaction.description.actions.map((action, i) => (
                  <ActionRow key={i} action={action} />
                ))}
                <dt>Network fee</dt>
                <dd>{fromUnits(transaction.network_fee, 9) || "0"} SOL</dd>
              </dl>
            )}
          </>
        )}
        <ErrorText>{error}</ErrorText>
        {status === "unlocked" && (
          <button disabled={busy || !shown} onClick={() => decide(true)}>
            {request.method === "connect" ? "Connect" : "Approve"}
          </button>
        )}
        <button className="nw-secondary" disabled={busy} onClick={() => decide(false)}>
          Decline
        </button>
      </main>
    </div>
  );
}

createRoot(document.getElementById("wallet")!).render(
  <ServerAccess>
    <Approve />
  </ServerAccess>,
);
