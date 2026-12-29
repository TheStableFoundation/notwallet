// The only way UI and worker talk. Commands and rules are in
// .agents/specs/browser-wallet/spec.md.

export const PROTOCOL_VERSION = 1;

/** Every network the wallet knows. A shell offers the ones it gives the engine an RPC for. */
export const NETWORKS = ["devnet", "testnet", "mainnet"] as const;
export type Network = (typeof NETWORKS)[number];
export const isNetwork = (value: unknown): value is Network => NETWORKS.includes(value as Network);

export type Account = {
  id: string;
  seed_id: string;
  index: number;
  name: string;
  pubkey: string;
};

export type Status = {
  status: "empty" | "locked" | "unlocked";
  network: Network;
  /** The networks this wallet offers. */
  networks: Network[];
};

export type TokenBalance = {
  mint: string;
  program: string;
  /** Smallest unit. */
  amount: string;
  decimals: number;
};

export type Balances = { lamports: string; tokens: TokenBalance[] };

export type TransferSummary = {
  recipient: string;
  mint: string | null;
  amount: string;
  received: string;
  fee: string;
  account_rent: string;
};

export type PreparedTransfer = {
  pending_id: string;
  /** Where it was prepared, and the only place it is sent. */
  network: Network;
  summary: TransferSummary;
  network_fee: string;
  decimals: number;
};

export type SiteAction =
  | { kind: "sol"; to: string; amount: string }
  | { kind: "token"; mint: string; to_account: string; amount: string; decimals: number }
  | { kind: "open_account"; owner: string; mint: string };

export type PreparedSite = {
  pending_id: string;
  network: Network;
  description: { actions: SiteAction[]; priority_fee: string };
  network_fee: string;
};

/** A transfer built for a signer outside this wallet. */
export type BuiltTransfer = {
  /** Base64 wire transaction with an empty signature. */
  transaction: string;
  network: Network;
  summary: TransferSummary;
  network_fee: string;
  decimals: number;
};

export type Commands = {
  get_status: [{}, Status];
  set_network: [{ network: Network }, {}];
  onboarding_create_wallet: [{ password: string }, { phrase: string }];
  import_solana_wallet: [{ phrase: string; password: string }, {}];
  unlock: [{ password: string }, {}];
  lock: [{}, {}];
  reveal_recovery_phrase: [{ password: string; seed_id: string }, { phrase: string }];
  get_all_keypairs: [{}, { accounts: Account[]; active: string }];
  derive_next_keypair: [{ seed_id: string }, {}];
  set_active_keypair: [{ id: string }, {}];
  update_username: [{ id: string; name: string }, {}];
  get_wallet_assets_balance: [{}, Balances];
  prepare_transfer: [{ to: string; amount: string; mint?: string }, PreparedTransfer];
  confirm_transaction: [{ pending_id: string }, { signature: string }];
  get_assets_for: [{ address: string }, Balances];
  build_transfer: [{ from: string; to: string; amount: string; mint?: string }, BuiltTransfer];
  prepare_site_transaction: [{ transaction: string; account: string; network?: Network }, PreparedSite];
  sign_transaction: [{ pending_id: string }, { transaction: string }];
  sign_message: [{ message: string }, { signature: string }];
  destroy_all_wallets: [{}, {}];
};

export type Command = keyof Commands;
export type Args<C extends Command> = Commands[C][0];
export type Result<C extends Command> = Commands[C][1];

export type Request = { v: number; id: number; command: string; args: unknown };
export type WalletError = { code: string; message: string };
export type Response =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: WalletError };
