// Runs in the page and registers NotWallet with Wallet Standard. It holds no
// secrets: everything it can do is a request the background may refuse.

import { decodeBase58, fromBase64, toBase64 } from "../../../packages/browser-wallet/src/base58";
import { chainOf, WALLET_NAME } from "../../../packages/browser-wallet/src/standard";

const FEATURES = ["solana:signTransaction", "solana:signAndSendTransaction", "solana:signMessage"] as const;

const CHAINS = __NETWORKS__.map(chainOf);

const waiting = new Map<number, (reply: any) => void>();
let nextId = 0;

window.addEventListener("message", (event) => {
  if (event.source !== window || event.data?.notwallet !== "response") return;
  waiting.get(event.data.id)?.(event.data.reply);
  waiting.delete(event.data.id);
});

async function request(method: string, params: object): Promise<any> {
  const reply: any = await new Promise((resolve) => {
    const id = ++nextId;
    waiting.set(id, resolve);
    window.postMessage({ notwallet: "request", id, method, params }, window.location.origin);
  });
  if (!reply || reply.error) throw new Error(reply?.error ?? "NotWallet did not answer.");
  return reply.result;
}

let accounts: readonly object[] = [];
const listeners = new Set<(properties: object) => void>();

function setAccount(address?: string) {
  accounts = address
    ? [{ address, publicKey: decodeBase58(address), chains: CHAINS, features: FEATURES }]
    : [];
  for (const listener of listeners) listener({ accounts });
}

/** Wallet Standard methods take several inputs; each gets its own approval. */
async function each<I, O>(inputs: I[], one: (input: I) => Promise<O>): Promise<O[]> {
  const outputs: O[] = [];
  for (const input of inputs) outputs.push(await one(input));
  return outputs;
}

type TransactionInput = { account: { address: string }; transaction: Uint8Array; chain?: string };

const transactionParams = ({ account, transaction, chain }: TransactionInput) => ({
  account: account.address,
  chain,
  transaction: toBase64(transaction),
});

const wallet = {
  version: "1.0.0",
  name: WALLET_NAME,
  icon: __ICON__,
  chains: CHAINS,
  get accounts() {
    return accounts;
  },
  features: {
    "standard:connect": {
      version: "1.0.0",
      connect: async (input?: { silent?: boolean }) => {
        const { address } = await request("connect", { silent: Boolean(input?.silent) });
        setAccount(address);
        return { accounts };
      },
    },
    "standard:disconnect": {
      version: "1.0.0",
      disconnect: async () => {
        await request("disconnect", {});
        setAccount();
      },
    },
    "standard:events": {
      version: "1.0.0",
      on: (_event: "change", listener: (properties: object) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    "solana:signTransaction": {
      version: "1.0.0",
      supportedTransactionVersions: ["legacy", 0],
      signTransaction: (...inputs: TransactionInput[]) =>
        each(inputs, async (input) => {
          const { transaction } = await request("signTransaction", transactionParams(input));
          return { signedTransaction: fromBase64(transaction) };
        }),
    },
    "solana:signAndSendTransaction": {
      version: "1.0.0",
      supportedTransactionVersions: ["legacy", 0],
      signAndSendTransaction: (...inputs: TransactionInput[]) =>
        each(inputs, async (input) => {
          const { signature } = await request("signAndSendTransaction", transactionParams(input));
          return { signature: decodeBase58(signature) };
        }),
    },
    "solana:signMessage": {
      version: "1.0.0",
      signMessage: (...inputs: { account: { address: string }; message: Uint8Array }[]) =>
        each(inputs, async ({ account, message }) => {
          const { signature } = await request("signMessage", {
            account: account.address,
            message: toBase64(message),
          });
          return { signedMessage: message, signature: decodeBase58(signature) };
        }),
    },
  },
};

const register = ({ register }: { register: (w: typeof wallet) => void }) => register(wallet);
window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
window.addEventListener("wallet-standard:app-ready", (event) => register((event as CustomEvent).detail));
