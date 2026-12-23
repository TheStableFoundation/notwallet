import QRCode from "qrcode";
import { useCallback, useEffect, useState } from "react";
import { fromUnits, toUnits } from "../amount";
import { WalletClientError, type Send } from "../client";
import type { Account, Balances, PreparedTransfer } from "../protocol";
import { ErrorText, Form, message, Password, Phrase, Remove, useAction } from "./App";

const SOL_DECIMALS = 9;
const short = (value: string) => `${value.slice(0, 4)}…${value.slice(-4)}`;
const explorer = (signature: string) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;

type View = "home" | "send" | "receive" | "settings";

export function Home({ send, onChange }: { send: Send; onChange: () => void }) {
  const [view, setView] = useState<View>("home");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [active, setActive] = useState("");
  const [balances, setBalances] = useState<Balances | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const result = await send("get_all_keypairs", {});
      setAccounts(result.accounts);
      setActive(result.active);
      setBalances(null);
      setBalances(await send("get_wallet_assets_balance", {}));
    } catch (e) {
      if (e instanceof WalletClientError && e.code === "locked") onChange();
      else setError(message(e));
    }
  }, [send, onChange]);

  useEffect(() => {
    load();
  }, [load]);

  const account = accounts.find((a) => a.id === active);
  if (!account) return error ? <ErrorText>{error}</ErrorText> : <p>Loading…</p>;
  const back = () => {
    setView("home");
    load();
  };

  if (view === "send") return <SendScreen send={send} balances={balances} onBack={back} />;
  if (view === "receive") return <Receive account={account} onBack={back} />;
  if (view === "settings") {
    return <Settings send={send} account={account} onBack={back} onChange={onChange} />;
  }

  return (
    <section>
      <label>
        Account
        <select
          value={active}
          onChange={async (e) => {
            try {
              await send("set_active_keypair", { id: e.target.value });
              await load();
            } catch (err) {
              setError(message(err));
            }
          }}
        >
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({short(a.pubkey)})
            </option>
          ))}
        </select>
      </label>

      <p className="nw-balance">
        {balances ? fromUnits(balances.lamports, SOL_DECIMALS) : "…"} <span>SOL</span>
      </p>
      {balances && balances.tokens.length > 0 && (
        <ul className="nw-tokens">
          {balances.tokens.map((token) => (
            <li key={token.mint}>
              <span title={token.mint}>{short(token.mint)}</span>
              <strong>{fromUnits(token.amount, token.decimals)}</strong>
            </li>
          ))}
        </ul>
      )}
      <ErrorText>{error}</ErrorText>
      {error && (
        <button className="nw-link" onClick={load}>
          Try again
        </button>
      )}

      <div className="nw-actions">
        <button onClick={() => setView("send")} disabled={!balances}>
          Send
        </button>
        <button onClick={() => setView("receive")}>Receive</button>
      </div>
      {balances?.lamports === "0" && (
        <p>
          Get free test SOL from the{" "}
          <a href="https://faucet.solana.com" target="_blank" rel="noreferrer">
            Solana faucet
          </a>
          .
        </p>
      )}
      <p className="nw-hint">Swapping and buying arrive when the wallet moves to mainnet.</p>
      <button className="nw-link" onClick={() => setView("settings")}>
        Settings
      </button>
    </section>
  );
}

function SendScreen({
  send,
  balances,
  onBack,
}: {
  send: Send;
  balances: Balances | null;
  onBack: () => void;
}) {
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [mint, setMint] = useState("");
  const [prepared, setPrepared] = useState<PreparedTransfer | null>(null);
  const [signature, setSignature] = useState("");
  const { busy, error, run, setError } = useAction();
  const token = balances?.tokens.find((t) => t.mint === mint);
  const decimals = token ? token.decimals : SOL_DECIMALS;
  const unit = token ? short(token.mint) : "SOL";

  if (signature) {
    return (
      <section>
        <h1>Sent</h1>
        <p>
          The network has your transaction.{" "}
          <a href={explorer(signature)} target="_blank" rel="noreferrer">
            Check that it went through
          </a>
          .
        </p>
        <button onClick={onBack}>Done</button>
      </section>
    );
  }

  if (prepared) {
    const { summary } = prepared;
    return (
      <section>
        <h1>Check before you send</h1>
        <dl>
          <dt>To</dt>
          <dd className="nw-address">{summary.recipient}</dd>
          <dt>They receive</dt>
          <dd>
            {fromUnits(summary.received, prepared.decimals)} {unit}
          </dd>
          <dt>NotWallet fee (0.25%)</dt>
          <dd>
            {fromUnits(summary.fee, prepared.decimals)} {unit}
          </dd>
          <dt>Network fee</dt>
          <dd>{fromUnits(prepared.network_fee, SOL_DECIMALS)} SOL</dd>
          {summary.account_rent !== "0" && (
            <>
              <dt>Opening a token account</dt>
              <dd>{fromUnits(summary.account_rent, SOL_DECIMALS)} SOL</dd>
            </>
          )}
        </dl>
        <ErrorText>{error}</ErrorText>
        <button
          disabled={busy}
          onClick={() =>
            run(async () => {
              try {
                const result = await send("confirm_transaction", { pending_id: prepared.pending_id });
                setSignature(result.signature);
              } catch (e) {
                // A prepared transaction works once: go back and prepare again.
                setPrepared(null);
                throw e;
              }
            })
          }
        >
          {busy ? "Sending…" : "Send"}
        </button>
        <button className="nw-link" onClick={() => setPrepared(null)}>
          Change
        </button>
      </section>
    );
  }

  return (
    <section>
      <h1>Send</h1>
      <Form
        onSubmit={() => {
          const units = toUnits(amount, decimals);
          if (!units) return setError("Enter an amount above zero.");
          run(async () => {
            setPrepared(await send("prepare_transfer", { to, amount: units, mint: mint || undefined }));
          });
        }}
      >
        <label>
          Recipient address
          <input value={to} autoComplete="off" spellCheck={false} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label>
          Coin
          <select value={mint} onChange={(e) => setMint(e.target.value)}>
            <option value="">SOL</option>
            {balances?.tokens.map((t) => (
              <option key={t.mint} value={t.mint}>
                {short(t.mint)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Amount
          <input value={amount} inputMode="decimal" autoComplete="off" onChange={(e) => setAmount(e.target.value)} />
        </label>
        <ErrorText>{error}</ErrorText>
        <button type="submit" disabled={busy || !to || !amount}>
          {busy ? "Checking…" : "Review"}
        </button>
        <button type="button" className="nw-link" onClick={onBack}>
          Back
        </button>
      </Form>
    </section>
  );
}

function Receive({ account, onBack }: { account: Account; onBack: () => void }) {
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    QRCode.toDataURL(account.pubkey, { margin: 1, width: 480 }).then(setCode, () => setCode(""));
  }, [account.pubkey]);
  return (
    <section>
      <h1>Receive</h1>
      {code && <img className="nw-qr" src={code} alt="QR code of your address" />}
      <p className="nw-address">{account.pubkey}</p>
      <button
        onClick={() => navigator.clipboard.writeText(account.pubkey).then(() => setCopied(true))}
      >
        {copied ? "Copied" : "Copy address"}
      </button>
      <button className="nw-link" onClick={onBack}>
        Back
      </button>
    </section>
  );
}

function Settings({
  send,
  account,
  onBack,
  onChange,
}: {
  send: Send;
  account: Account;
  onBack: () => void;
  onChange: () => void;
}) {
  const [name, setName] = useState(account.name);
  const [password, setPassword] = useState("");
  const [phrase, setPhrase] = useState("");
  const [removing, setRemoving] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <section>
      <h1>Settings</h1>
      <Form
        onSubmit={() =>
          run(async () => {
            await send("update_username", { id: account.id, name });
            onBack();
          })
        }
      >
        <label>
          Account name
          <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" disabled={busy}>
          Save name
        </button>
      </Form>
      <button
        className="nw-secondary"
        disabled={busy}
        onClick={() =>
          run(async () => {
            await send("derive_next_keypair", { seed_id: account.seed_id });
            onBack();
          })
        }
      >
        Add an account
      </button>

      <h2>Recovery phrase</h2>
      {phrase ? (
        <>
          <Phrase phrase={phrase} />
          <button className="nw-secondary" onClick={() => setPhrase("")}>
            Hide
          </button>
        </>
      ) : (
        <Form
          onSubmit={() =>
            run(async () => {
              setPhrase(
                (await send("reveal_recovery_phrase", { password, seed_id: account.seed_id })).phrase,
              );
              setPassword("");
            })
          }
        >
          <Password label="Password" value={password} onChange={setPassword} autoComplete="current-password" />
          <button type="submit" className="nw-secondary" disabled={busy || !password}>
            Show phrase
          </button>
        </Form>
      )}
      <ErrorText>{error}</ErrorText>

      <h2>This browser</h2>
      <button
        onClick={() =>
          run(async () => {
            await send("lock", {});
            onChange();
          })
        }
      >
        Lock now
      </button>
      {removing ? (
        <Remove send={send} onDone={onChange} />
      ) : (
        <button className="nw-link" onClick={() => setRemoving(true)}>
          Remove wallet
        </button>
      )}
      <button className="nw-link" onClick={onBack}>
        Back
      </button>
    </section>
  );
}
