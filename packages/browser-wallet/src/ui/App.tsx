// The wallet screens, shared by app.notwallet.eu and the extension. No inline
// styles or scripts: the web app's content security policy forbids them.

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { WalletClientError, type Send } from "../client";
import type { Network, Status } from "../protocol";
import { ExtensionHome, Home } from "./Home";
import type { ExternalSigner } from "../standard";
import "./wallet.css";

export const MIN_PASSWORD_LENGTH = 10;

export function message(error: unknown): string {
  return error instanceof WalletClientError ? error.message : "Something went wrong. Try again.";
}

/** Runs a form action once at a time and shows why it failed. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}

export function Form({ onSubmit, children }: { onSubmit: () => void; children: ReactNode }) {
  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  );
}

export function ErrorText({ children }: { children: string }) {
  return (
    <p className="nw-error" role="alert">
      {children}
    </p>
  );
}

export function Password({
  label,
  value,
  onChange,
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
}) {
  return (
    <label>
      {label}
      <input
        type="password"
        value={value}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function NewPassword({ onChange }: { onChange: (password: string | null) => void }) {
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const valid = first.length >= MIN_PASSWORD_LENGTH && first === second;
  useEffect(() => onChange(valid ? first : null), [valid, first]);
  return (
    <>
      <Password label="Password" value={first} onChange={setFirst} autoComplete="new-password" />
      <Password label="Repeat password" value={second} onChange={setSecond} autoComplete="new-password" />
      <p className="nw-hint">
        At least {MIN_PASSWORD_LENGTH} characters. It locks the wallet in this browser and can't be
        reset.
      </p>
    </>
  );
}

export function Phrase({ phrase }: { phrase: string }) {
  return (
    <ol className="nw-phrase">
      {phrase.split(" ").map((word, i) => (
        <li key={i}>{word}</li>
      ))}
    </ol>
  );
}

/** Three different word positions to ask back. */
function positions(length: number): number[] {
  const chosen = new Set<number>();
  const random = new Uint32Array(1);
  while (chosen.size < 3) chosen.add(crypto.getRandomValues(random)[0] % length);
  return [...chosen].sort((a, b) => a - b);
}

function Backup({ phrase, onDone }: { phrase: string; onDone: () => void }) {
  const [checking, setChecking] = useState(false);
  const [asked] = useState(() => positions(phrase.split(" ").length));
  const [answers, setAnswers] = useState<string[]>(["", "", ""]);
  const [error, setError] = useState("");
  const words = phrase.split(" ");

  if (!checking) {
    return (
      <section>
        <h1>Write down your recovery phrase</h1>
        <p>
          These words are the only way back if you forget the password or clear this browser. Keep
          them offline. Anyone who has them has your coins.
        </p>
        <Phrase phrase={phrase} />
        <button onClick={() => setChecking(true)}>I wrote it down</button>
      </section>
    );
  }
  return (
    <section>
      <h1>Check your copy</h1>
      <Form
        onSubmit={() => {
          const right = asked.every((position, i) => answers[i].trim().toLowerCase() === words[position]);
          if (right) onDone();
          else setError("That doesn't match. Look at your copy again.");
        }}
      >
        {asked.map((position, i) => (
          <label key={position}>
            Word {position + 1}
            <input
              value={answers[i]}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))}
            />
          </label>
        ))}
        <ErrorText>{error}</ErrorText>
        <button type="submit">Confirm</button>
        <button type="button" className="nw-link" onClick={() => setChecking(false)}>
          Show the phrase again
        </button>
      </Form>
    </section>
  );
}

function Welcome({ send, onDone }: { send: Send; onDone: () => void }) {
  const [view, setView] = useState<"start" | "create" | "import">("start");
  const [password, setPassword] = useState<string | null>(null);
  const [phrase, setPhrase] = useState("");
  const [created, setCreated] = useState("");
  const { busy, error, run, setError } = useAction();
  const go = (next: typeof view) => {
    setError("");
    setPhrase("");
    setView(next);
  };

  if (created) return <Backup phrase={created} onDone={onDone} />;
  if (view === "start") {
    return (
      <section>
        <h1>A Solana wallet in your browser</h1>
        <p>Your keys are made and encrypted here. We never receive them.</p>
        <button onClick={() => go("create")}>Create a wallet</button>
        <button className="nw-secondary" onClick={() => go("import")}>
          I have a recovery phrase
        </button>
      </section>
    );
  }
  const creating = view === "create";
  return (
    <section>
      <h1>{creating ? "Choose a password" : "Restore your wallet"}</h1>
      <Form
        onSubmit={() =>
          run(async () => {
            if (!password) throw new WalletClientError("input", "Enter the same password twice.");
            if (creating) {
              setCreated((await send("onboarding_create_wallet", { password })).phrase);
            } else {
              await send("import_solana_wallet", { phrase, password });
              onDone();
            }
          })
        }
      >
        {!creating && (
          <label>
            Recovery phrase
            <textarea
              rows={3}
              value={phrase}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => setPhrase(e.target.value)}
            />
          </label>
        )}
        <NewPassword onChange={setPassword} />
        <ErrorText>{error}</ErrorText>
        <button type="submit" disabled={busy || !password}>
          {busy ? "Working…" : creating ? "Create wallet" : "Restore wallet"}
        </button>
        <button type="button" className="nw-link" onClick={() => go("start")}>
          Back
        </button>
      </Form>
    </section>
  );
}

export function Remove({ send, onDone }: { send: Send; onDone: () => void }) {
  const [typed, setTyped] = useState("");
  const { busy, error, run } = useAction();
  return (
    <Form
      onSubmit={() =>
        run(async () => {
          await send("destroy_all_wallets", {});
          onDone();
        })
      }
    >
      <p>
        This erases the wallet from this browser. Only your recovery phrase can bring it back. Type{" "}
        <strong>remove</strong> to confirm.
      </p>
      <label>
        Confirmation
        <input value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
      </label>
      <ErrorText>{error}</ErrorText>
      <button type="submit" className="nw-danger" disabled={busy || typed !== "remove"}>
        Remove wallet
      </button>
    </Form>
  );
}

function Locked({ send, onDone }: { send: Send; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [forgot, setForgot] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <section>
      <h1>Welcome back</h1>
      <Form
        onSubmit={() =>
          run(async () => {
            await send("unlock", { password });
            onDone();
          })
        }
      >
        <Password label="Password" value={password} onChange={setPassword} autoComplete="current-password" />
        <ErrorText>{error}</ErrorText>
        <button type="submit" disabled={busy || !password}>
          {busy ? "Unlocking…" : "Unlock"}
        </button>
      </Form>
      {forgot ? (
        <Remove send={send} onDone={onDone} />
      ) : (
        <button className="nw-link" onClick={() => setForgot(true)}>
          Forgot your password?
        </button>
      )}
    </section>
  );
}

export const NETWORK_NAMES: Record<Network, string> = { devnet: "Devnet", testnet: "Testnet", mainnet: "Mainnet" };
export const networkLabel = (network: Network) =>
  network === "mainnet" ? NETWORK_NAMES[network] : `${NETWORK_NAMES[network]} (test)`;
/** Mainnet coins are real money, so its badge stands out. */
export const badgeClass = (network: Network) => (network === "mainnet" ? "nw-badge nw-real" : "nw-badge");

function NetworkSwitch({
  network,
  networks,
  disabled,
  onChange,
}: {
  network: Network;
  networks: Network[];
  disabled: boolean;
  onChange: (network: Network) => void;
}) {
  return (
    <select
      className={badgeClass(network)}
      aria-label="Network"
      title={network === "mainnet" ? "Coins on mainnet are real money" : "Coins on test networks have no value"}
      value={network}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as Network)}
    >
      {networks.map((name) => (
        <option key={name} value={name}>
          {networkLabel(name)}
        </option>
      ))}
    </select>
  );
}

export function App({
  send,
  findExtension,
  settings,
}: {
  send: Send;
  /** Set on the web, where the extension can be the signer instead. */
  findExtension?: (found: (signer: ExternalSigner) => void) => void;
  /** Extra settings of the shell showing the wallet. */
  settings?: ReactNode;
}) {
  const [signer, setSigner] = useState<ExternalSigner | null>(null);
  const [extensionAddress, setExtensionAddress] = useState("");
  const extension = useAction();
  useEffect(() => findExtension?.((found) => setSigner(() => found)), [findExtension]);
  const [status, setStatus] = useState<Status["status"] | null>(null);
  const [network, setNetwork] = useState<Network>("devnet");
  const [networks, setNetworks] = useState<Network[]>([]);
  const switching = useAction();
  const [failed, setFailed] = useState("");
  /** Keeps onboarding mounted while the new phrase is backed up. */
  const [onboarding, setOnboarding] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const { status, network, networks } = await send("get_status", {});
      setNetwork(network);
      setNetworks(networks);
      setStatus(status);
      if (status === "empty") setOnboarding(true);
    } catch (error) {
      setFailed(message(error));
    }
  }, [send]);

  useEffect(() => {
    refresh();
    // Notices auto-lock while the page sits open.
    const timer = setInterval(refresh, 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const finish = () => {
    setOnboarding(false);
    refresh();
  };

  let screen: ReactNode = <p>Opening your wallet…</p>;
  if (failed) screen = <ErrorText>{failed}</ErrorText>;
  else if (status === "locked") screen = <Locked send={send} onDone={finish} />;
  else if (status === "empty" || (onboarding && status === "unlocked")) {
    screen = <Welcome send={send} onDone={finish} />;
  } else if (status === "unlocked") {
    // Keyed by network: switching starts again from the home screen.
    screen = <Home key={network} network={network} send={send} onChange={refresh} extra={settings} />;
  }

  const offerExtension = signer && (status === "locked" || status === "empty");
  if (signer && extensionAddress) {
    screen = (
      <ExtensionHome
        key={network}
        send={send}
        signer={signer}
        address={extensionAddress}
        onDisconnect={() => setExtensionAddress("")}
      />
    );
  }

  return (
    <div className="nw">
      <header>
        <span className="nw-brand">NotWallet</span>
        <NetworkSwitch
          network={network}
          networks={networks}
          disabled={switching.busy || !status}
          onChange={(next) =>
            switching.run(async () => {
              await send("set_network", { network: next });
              await refresh();
            })
          }
        />
      </header>
      <main>
        <ErrorText>{switching.error}</ErrorText>
        {screen}
        {offerExtension && !extensionAddress && (
          <>
            <ErrorText>{extension.error}</ErrorText>
            <button
              className="nw-secondary"
              disabled={extension.busy}
              onClick={() => extension.run(async () => setExtensionAddress(await signer.connect()))}
            >
              Use the extension
            </button>
          </>
        )}
      </main>
    </div>
  );
}
