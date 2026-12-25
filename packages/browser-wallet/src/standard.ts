// The app side of Wallet Standard, only as much as using the NotWallet
// extension needs.

import { encodeBase58, fromBase64 } from "./base58";
import { WalletClientError } from "./client";
import { isNetwork, NETWORKS, type Network } from "./protocol";

export const WALLET_NAME = "NotWallet";
export const chainOf = (network: Network) => `solana:${network}` as const;
export const CHAINS = NETWORKS.map(chainOf);
export function networkOf(chain: string): Network | null {
  const network = chain.replace(/^solana:/, "");
  return chain.startsWith("solana:") && isNetwork(network) ? network : null;
}

export type ExternalSigner = {
  connect(): Promise<string>;
  disconnect(): Promise<void>;
  /** Signs a base64 transaction in the extension and returns its signature. */
  signAndSend(transaction: string, address: string, network: Network): Promise<string>;
};

function adapt(wallet: any): ExternalSigner {
  const feature = (name: string) => wallet.features[name];
  return {
    async connect() {
      const { accounts } = await feature("standard:connect").connect();
      if (!accounts[0]) throw new Error("The extension did not share an account.");
      return accounts[0].address;
    },
    disconnect: () => feature("standard:disconnect").disconnect(),
    async signAndSend(transaction, address, network) {
      // An extension from before testnet only knows devnet.
      if (!wallet.chains.includes(chainOf(network))) {
        throw new WalletClientError("outdated", `Update the NotWallet extension to use ${network}.`);
      }
      const account = wallet.accounts.find((a: any) => a.address === address);
      const [result] = await feature("solana:signAndSendTransaction").signAndSendTransaction({
        account,
        chain: chainOf(network),
        transaction: fromBase64(transaction),
      });
      return encodeBase58(result.signature);
    },
  };
}

/** Calls `found` when the extension announces itself, before or after this. */
export function watchForExtension(found: (signer: ExternalSigner) => void) {
  const api = {
    register(...wallets: any[]) {
      const wallet = wallets.find((w) => w.name === WALLET_NAME && w.chains.includes(chainOf("devnet")));
      if (wallet) found(adapt(wallet));
      return () => {};
    },
  };
  window.addEventListener("wallet-standard:register-wallet", (event) =>
    (event as CustomEvent).detail(api),
  );
  window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
}
