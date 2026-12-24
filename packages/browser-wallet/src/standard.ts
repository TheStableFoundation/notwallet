// The app side of Wallet Standard, only as much as using the NotWallet
// extension needs.

import { encodeBase58, fromBase64 } from "./base58";

export const WALLET_NAME = "NotWallet";
export const CHAIN = "solana:devnet";

export type ExternalSigner = {
  connect(): Promise<string>;
  disconnect(): Promise<void>;
  /** Signs a base64 transaction in the extension and returns its signature. */
  signAndSend(transaction: string, address: string): Promise<string>;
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
    async signAndSend(transaction, address) {
      const account = wallet.accounts.find((a: any) => a.address === address);
      const [result] = await feature("solana:signAndSendTransaction").signAndSendTransaction({
        account,
        chain: CHAIN,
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
      const wallet = wallets.find((w) => w.name === WALLET_NAME && w.chains.includes(CHAIN));
      if (wallet) found(adapt(wallet));
      return () => {};
    },
  };
  window.addEventListener("wallet-standard:register-wallet", (event) =>
    (event as CustomEvent).detail(api),
  );
  window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
}
