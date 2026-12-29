// The worker side: answers protocol requests with the Rust session, storage and
// the network. Keys never leave the session.

import {
  isNetwork,
  NETWORKS,
  PROTOCOL_VERSION,
  type Command,
  type Network,
  type Request,
  type Response,
  type WalletError,
} from "./protocol";
import { RpcError, type Rpc } from "./rpc";
import { StaleVault, type NetworkStorage, type SessionKeys, type VaultStorage } from "./storage";

export const AUTO_LOCK_SECONDS = 15 * 60;
const TOKEN_PROGRAMS = [
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
];
const TOKEN_ACCOUNT_SIZE = 165;
// The default, "finalized", hides a deposit for about 13 seconds.
const COMMITMENT = "confirmed";

/** The generated `Wallet` class. */
export type Session = { handle(command: string, args: string, now: number): string };

export type Dependencies = {
  session: Session;
  storage: VaultStorage;
  network: NetworkStorage;
  /** One per offered network. Devnet, the default, is always one. */
  rpc: { devnet: Rpc } & Partial<Record<Network, Rpc>>;
  /** Set in the extension, whose worker is stopped when idle. */
  sessionKeys?: SessionKeys;
  now?: () => number;
};

class Refused extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function text(args: any, name: string): string {
  const value = args?.[name];
  if (typeof value !== "string") throw new Refused("invalid_input", `Missing ${name}`);
  return value;
}

/** Token-2022 mints can keep part of every transfer. */
function takesTransferFee(mint: any): boolean {
  const config = mint.extensions?.find((e: any) => e.extension === "transferFeeConfig")?.state;
  // Both, so a fee that is about to start counts too.
  return [config?.olderTransferFee, config?.newerTransferFee].some(
    (fee) => fee && Number(fee.transferFeeBasisPoints) > 0 && Number(fee.maximumFee) > 0,
  );
}

export function createEngine({ session, storage, network: choice, rpc, sessionKeys, now }: Dependencies) {
  const offered = NETWORKS.filter((name) => rpc[name]);
  const isOffered = (value: unknown): value is Network => isNetwork(value) && offered.includes(value);
  /** A stored choice this build doesn't offer reads as devnet. */
  const current = async (): Promise<Network> => {
    const stored = await choice.get();
    return isOffered(stored) ? stored : "devnet";
  };
  /** Only for offered networks, which every caller has checked. */
  const on = (network: Network) => rpc[network]!;
  const clock = now ?? (() => Math.floor(Date.now() / 1000));
  let lastUsed = clock();
  let queue: Promise<unknown> = Promise.resolve();
  /** Nonce of the envelope the session was loaded from or last wrote. */
  let loaded: string | null = null;
  /** The network each prepared transaction belongs to. */
  const pending = new Map<string, Network>();

  function call(command: string, args: object = {}): any {
    const reply = JSON.parse(session.handle(command, JSON.stringify(args), clock()));
    if (!reply.ok) throw new Refused(reply.error.code, reply.error.message);
    return reply.result;
  }

  const unlocked = () => call("state").unlocked as boolean;

  async function lock() {
    call("lock");
    await sessionKeys?.clear();
  }

  /** Locks after inactivity, or brings back a session the browser stopped. */
  async function refresh() {
    if (unlocked()) {
      const stored = await storage.get();
      // Removed or changed in another tab: what is in memory is out of date.
      if (clock() - lastUsed >= AUTO_LOCK_SECONDS || stored?.nonce !== loaded) await lock();
      return;
    }
    const held = await sessionKeys?.get();
    if (!held) return;
    const envelope = await storage.get();
    if (!envelope || held.expires <= clock()) return sessionKeys!.clear();
    call("unlock", { key: held.key, envelope });
    loaded = envelope.nonce;
    // Restoring is not activity: the idle clock carries on from before.
    lastUsed = held.expires - AUTO_LOCK_SECONDS;
  }

  async function holdKey() {
    if (!sessionKeys || !unlocked()) return;
    await sessionKeys.set({ key: call("export_key").key, expires: clock() + AUTO_LOCK_SECONDS });
  }

  /** Runs a session command that changes the vault and stores the result. */
  async function save(command: string, args: object) {
    // A new vault expects nothing to be stored.
    const expected = unlocked() ? loaded : null;
    const result = call(command, args);
    try {
      await storage.set(result.envelope, expected);
    } catch (error) {
      // Memory must not run ahead of what is on disk.
      await lock();
      if (error instanceof StaleVault) {
        throw new Refused("stale", "Your wallet changed in another tab. Unlock it and try again.");
      }
      throw new Refused("storage", "Could not save your wallet in this browser.");
    }
    loaded = result.envelope.nonce;
    const { envelope: _, ...rest } = result;
    return rest;
  }

  async function activeAddress(): Promise<string> {
    const state = call("state");
    const account = state.accounts?.find((a: any) => a.id === state.active);
    if (!account) throw new Refused("locked", "Unlock your wallet first");
    return account.pubkey;
  }

  async function balances(address: string) {
    const ask = on(await current());
    const [balance, ...owned] = await Promise.all([
      ask("getBalance", [address, { commitment: COMMITMENT }]),
      ...TOKEN_PROGRAMS.map((programId) =>
        ask("getTokenAccountsByOwner", [address, { programId }, { encoding: "jsonParsed", commitment: COMMITMENT }]),
      ),
    ]);
    const tokens = owned.flatMap((response, i) =>
      response.value
        .map((entry: any) => entry.account.data.parsed.info)
        .map((info: any) => ({
          mint: info.mint,
          program: TOKEN_PROGRAMS[i],
          amount: info.tokenAmount.amount,
          decimals: info.tokenAmount.decimals,
        }))
        .filter((token: any) => token.amount !== "0"),
    );
    return { lamports: String(balance.value), tokens };
  }

  async function networkFee(network: Network, message: string) {
    const { value } = await on(network)("getFeeForMessage", [message, { commitment: COMMITMENT }]);
    // A guess could show less than the network takes.
    if (value === null || value === undefined) {
      throw new Refused("network", "Could not read the network fee. Try again.");
    }
    return String(value);
  }

  /** Looks up what a transfer needs and has Rust build it for `from`. */
  async function transfer(from: string, args: any) {
    const network = await current();
    const ask = on(network);
    const to = text(args, "to").trim();
    const amount = text(args, "amount");
    const mint: string | undefined = args.mint || undefined;

    let program: string | undefined;
    let decimals = 9;
    if (mint) {
      const info = (await ask("getAccountInfo", [mint, { encoding: "jsonParsed", commitment: COMMITMENT }])).value;
      if (!info?.data?.parsed) throw new Refused("invalid_input", "That token was not found.");
      // The summary shows the amount sent as the amount received.
      if (takesTransferFee(info.data.parsed.info)) {
        throw new Refused("invalid_input", "That token takes its own fee on every transfer. NotWallet can't send it yet.");
      }
      program = info.owner;
      decimals = info.data.parsed.info.decimals;
    }

    const addresses = call("transfer_accounts", { from, to, mint, program });
    const lookup = mint ? [addresses.to, addresses.recipient, addresses.treasury] : [addresses.to];
    const [accounts, blockhash, rent] = await Promise.all([
      ask("getMultipleAccounts", [lookup, { encoding: "base64", commitment: COMMITMENT }]),
      ask("getLatestBlockhash", [{ commitment: COMMITMENT }]),
      ask("getMinimumBalanceForRentExemption", [TOKEN_ACCOUNT_SIZE]),
    ]);
    const [recipient, recipientToken, treasuryToken] = accounts.value;

    return {
      network,
      decimals,
      request: {
        from,
        to,
        amount,
        token: mint
          ? {
              mint,
              decimals,
              program,
              recipient_has_account: Boolean(recipientToken),
              treasury_has_account: Boolean(treasuryToken),
            }
          : null,
        recipient_owner: recipient?.owner ?? null,
        blockhash: blockhash.value.blockhash,
        token_account_rent: String(rent),
      },
    };
  }

  async function prepareTransfer(args: any) {
    const { request, decimals, network } = await transfer(await activeAddress(), args);
    const prepared = call("prepare_transfer", request);
    const network_fee = await networkFee(network, prepared.message);
    pending.set(prepared.pending_id, network);
    return {
      pending_id: prepared.pending_id,
      network,
      summary: prepared.summary,
      network_fee,
      decimals,
    };
  }

  async function buildTransfer(args: any) {
    const { request, decimals, network } = await transfer(text(args, "from"), args);
    const built = call("build_transfer", request);
    return {
      transaction: built.transaction,
      network,
      summary: built.summary,
      network_fee: await networkFee(network, built.message),
      decimals,
    };
  }

  /** Signs a prepared transaction and says which network it belongs to. */
  function confirm(args: any): { transaction: string; network: Network } {
    const id = text(args, "pending_id");
    const signed = call("confirm", { id });
    const network = pending.get(id);
    pending.delete(id);
    if (!network) throw new Refused("expired", "You switched networks. Start again.");
    return { transaction: signed.transaction, network };
  }

  async function send({ transaction, network }: { transaction: string; network: Network }) {
    const signature = await on(network)("sendTransaction", [
      transaction,
      { encoding: "base64", preflightCommitment: COMMITMENT },
    ]);
    return { signature };
  }

  const commands: Record<Command, (args: any) => Promise<unknown>> = {
    async get_status() {
      const status = unlocked() ? "unlocked" : (await storage.get()) ? "locked" : "empty";
      return { status, network: await current(), networks: offered };
    },
    async set_network(args) {
      if (!isOffered(args?.network)) throw new Refused("invalid_input", "Unknown network");
      await choice.set(args.network);
      pending.clear();
      return {};
    },
    async onboarding_create_wallet(args) {
      return save("create", { password: text(args, "password"), has_vault: Boolean(await storage.get()) });
    },
    async import_solana_wallet(args) {
      return save("import", {
        phrase: text(args, "phrase"),
        password: typeof args.password === "string" ? args.password : "",
        has_vault: Boolean(await storage.get()),
      });
    },
    async unlock(args) {
      const envelope = await storage.get();
      if (!envelope) throw new Refused("invalid_input", "There is no wallet in this browser.");
      const result = call("unlock", { password: text(args, "password"), envelope });
      loaded = envelope.nonce;
      return result;
    },
    async lock() {
      await lock();
      return {};
    },
    async reveal_recovery_phrase(args) {
      return call("reveal", {
        password: text(args, "password"),
        seed_id: text(args, "seed_id"),
        envelope: await storage.get(),
      });
    },
    async get_all_keypairs() {
      const { accounts, active } = call("state");
      if (!accounts) throw new Refused("locked", "Unlock your wallet first");
      return { accounts, active };
    },
    derive_next_keypair: (args) => save("derive_next", { id: text(args, "seed_id") }),
    set_active_keypair: (args) => save("set_active", { id: text(args, "id") }),
    update_username: (args) => save("rename", { id: text(args, "id"), name: text(args, "name") }),
    get_wallet_assets_balance: async () => balances(await activeAddress()),
    get_assets_for: (args) => balances(text(args, "address")),
    prepare_transfer: prepareTransfer,
    build_transfer: buildTransfer,
    async prepare_site_transaction(args) {
      // A site may name a network other than the chosen one.
      const named: unknown = args.network;
      if (named !== undefined && !isOffered(named)) throw new Refused("invalid_input", "Unknown network");
      const network: Network = named ?? (await current());
      const prepared = call("prepare_site", {
        transaction: text(args, "transaction"),
        account: text(args, "account"),
      });
      // The name is only the site's word, and signed bytes work on whichever
      // network knows the blockhash. So ask the named one.
      const { value } = await on(network)("isBlockhashValid", [prepared.blockhash, { commitment: "processed" }]);
      if (!value) {
        throw new Refused(
          "rejected",
          `This transaction has expired or was not made for ${network}. NotWallet won't sign it.`,
        );
      }
      const network_fee = await networkFee(network, prepared.message);
      pending.set(prepared.pending_id, network);
      return {
        pending_id: prepared.pending_id,
        network,
        description: prepared.description,
        network_fee,
      };
    },
    async sign_transaction(args) {
      return { transaction: confirm(args).transaction };
    },
    async confirm_transaction(args) {
      return send(confirm(args));
    },
    async sign_message(args) {
      return call("sign_message", { message: text(args, "message") });
    },
    async destroy_all_wallets() {
      await lock();
      await storage.clear();
      return {};
    },
  };

  async function run(request: Request): Promise<Response> {
    const { id } = request;
    const fail = (error: WalletError): Response => ({ id, ok: false, error });
    if (request.v !== PROTOCOL_VERSION || !Object.hasOwn(commands, request.command)) {
      return fail({ code: "unknown_command", message: "Unknown command" });
    }
    try {
      await refresh();
      const result = await commands[request.command as Command](request.args);
      lastUsed = clock();
      await holdKey();
      return { id, ok: true, result };
    } catch (error) {
      if (error instanceof Refused) return fail({ code: error.code, message: error.message });
      if (error instanceof RpcError) return fail({ code: "network", message: error.message });
      // Unexpected errors are not echoed: they could quote arguments.
      return fail({ code: "internal", message: "Something went wrong." });
    }
  }

  return {
    /** Requests run one at a time, so vault writes can't interleave. */
    handle(request: Request): Promise<Response> {
      const next = queue.then(() => run(request));
      queue = next;
      return next;
    },
    /** Call from a timer so an idle wallet locks without waiting for a request. */
    expire(): Promise<void> {
      const next = queue.then(refresh);
      queue = next.catch(() => {});
      return next;
    },
  };
}
