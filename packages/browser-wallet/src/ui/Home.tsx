import QRCode from "qrcode";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { fromUnits, toUnits } from "../amount";
import { WalletClientError, type Send } from "../client";
import type { Account, Balances, Network, TransferSummary } from "../protocol";
import type { ExternalSigner } from "../standard";
import { ErrorText, Form, message, NETWORK_NAMES, Password, Phrase, Remove, useAction } from "./App";

const SOL_DECIMALS = 9;
const short = (value: string) => `${value.slice(0, 4)}…${value.slice(-4)}`;
const explorer = (signature: string, network: Network) =>
  // Mainnet is the explorer's default and has no cluster name of its own.
  `https://explorer.solana.com/tx/${signature}${network === "mainnet" ? "" : `?cluster=${network}`}`;

type View = "home" | "send" | "receive" | "settings";

/** A transfer waiting for the user's yes. */
type Review = {
  network: Network;
  summary: TransferSummary;
  network_fee: string;
  decimals: number;
  confirm: () => Promise<string>;
};
type Prepare = (input: { to: string; amount: string; mint?: string }) => Promise<Review>;

export function Home({
  network,
  send,
  onChange,
  extra,
}: {
  network: Network;
  send: Send;
  onChange: () => void;
  extra?: ReactNode;
}) {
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

  const prepare: Prepare = async (input) => {
    const prepared = await send("prepare_transfer", input);
    return {
      ...prepared,
      confirm: async () => (await send("confirm_transaction", { pending_id: prepared.pending_id })).signature,
    };
  };
  if (view === "send") return <SendScreen prepare={prepare} balances={balances} onBack={back} />;
  if (view === "receive") return <Receive address={account.pubkey} onBack={back} />;
  if (view === "settings") {
    return <Settings send={send} account={account} onBack={back} onChange={onChange} extra={extra} />;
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

      <Holdings balances={balances} />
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
      {network !== "mainnet" && balances?.lamports === "0" && (
        <p>
          Get free test SOL from the{" "}
          <a href="https://faucet.solana.com" target="_blank" rel="noreferrer">
            Solana faucet
          </a>
          .
        </p>
      )}
      <p className="nw-hint">Swapping isn't available yet.</p>
      <button className="nw-link" onClick={() => setView("settings")}>
        Settings
      </button>
    </section>
  );
}

function Holdings({ balances }: { balances: Balances | null }) {
  return (
    <>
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
    </>
  );
}

function SendScreen({
  prepare,
  balances,
  onBack,
}: {
  prepare: Prepare;
  balances: Balances | null;
  onBack: () => void;
}) {
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [mint, setMint] = useState("");
  const [prepared, setPrepared] = useState<Review | null>(null);
  const [sent, setSent] = useState<{ signature: string; network: Network } | null>(null);
  const { busy, error, run, setError } = useAction();
  const token = balances?.tokens.find((t) => t.mint === mint);
  const decimals = token ? token.decimals : SOL_DECIMALS;
  const unit = token ? short(token.mint) : "SOL";

  if (sent) {
    return (
      <section>
        <h1>Sent</h1>
        <p>
          The network has your transaction.{" "}
          <a href={explorer(sent.signature, sent.network)} target="_blank" rel="noreferrer">
            Check that it went through
          </a>
          before you send it again.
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
          <dt>Network</dt>
          <dd>
            {NETWORK_NAMES[prepared.network]}
            {prepared.network === "mainnet" && ", real money"}
          </dd>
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
                setSent({ signature: await prepared.confirm(), network: prepared.network });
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
            setPrepared(await prepare({ to, amount: units, mint: mint || undefined }));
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

function Receive({ address, onBack }: { address: string; onBack: () => void }) {
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    QRCode.toDataURL(address, { margin: 1, width: 480 }).then(setCode, () => setCode(""));
  }, [address]);
  return (
    <section>
      <h1>Receive</h1>
      {code && <img className="nw-qr" src={code} alt="QR code of your address" />}
      <p className="nw-address">{address}</p>
      <button
        onClick={() => navigator.clipboard.writeText(address).then(() => setCopied(true))}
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
  extra,
}: {
  send: Send;
  account: Account;
  onBack: () => void;
  onChange: () => void;
  extra?: ReactNode;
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

      {extra}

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

/** The web app using the extension's keys: it builds, the extension signs. */
export function ExtensionHome({
  send,
  signer,
  address,
  onDisconnect,
}: {
  send: Send;
  signer: ExternalSigner;
  address: string;
  onDisconnect: () => void;
}) {
  const [view, setView] = useState<"home" | "send" | "receive">("home");
  const [balances, setBalances] = useState<Balances | null>(null);
  const { error, run } = useAction();
  const load = useCallback(
    () => run(async () => setBalances(await send("get_assets_for", { address }))),
    [send, address, run],
  );
  useEffect(() => {
    load();
  }, [load]);
  const back = () => {
    setView("home");
    load();
  };

  const prepare: Prepare = async (input) => {
    const built = await send("build_transfer", { from: address, ...input });
    return { ...built, confirm: () => signer.signAndSend(built.transaction, address, built.network) };
  };
  if (view === "send") return <SendScreen prepare={prepare} balances={balances} onBack={back} />;
  if (view === "receive") return <Receive address={address} onBack={back} />;
  return (
    <section>
      <p>
        Using your extension account <span className="nw-address">{short(address)}</span>
      </p>
      <Holdings balances={balances} />
      <ErrorText>{error}</ErrorText>
      <div className="nw-actions">
        <button onClick={() => setView("send")} disabled={!balances}>
          Send
        </button>
        <button onClick={() => setView("receive")}>Receive</button>
      </div>
      <button
        className="nw-link"
        onClick={() => run(async () => signer.disconnect().then(onDisconnect))}
      >
        Disconnect
      </button>
    </section>
  );
}
