import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import initWasm, { Wallet } from "../wasm/smbcloud_wallet_wasm.js";
import { createClient } from "./client";
import { AUTO_LOCK_SECONDS, createEngine } from "./engine";
import type { Network } from "./protocol";
import type { Rpc } from "./rpc";
import { extensionNetwork, type Envelope, type NetworkStorage, type SessionKeys, type VaultStorage } from "./storage";

const PASSWORD = "correct horse battery";
const PHRASE = `${"abandon ".repeat(11)}about`;
const RECIPIENT = "GHwjki2QkzkY9ZsDWEpvxk8EAckm8FuAtsohQYW9RFnj";

beforeAll(async () => {
  await initWasm({ module_or_path: readFileSync(new URL("../wasm/smbcloud_wallet_wasm_bg.wasm", import.meta.url)) });
});

function memory<T>() {
  let value: T | null = null;
  return {
    get: async () => value,
    set: async (next: T) => void (value = next),
    clear: async () => void (value = null),
  };
}

const sent: string[] = [];
let fee: number | null = 5000;
const BLOCKHASH = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
/** Blockhashes the network under test knows. */
let validOn: string[] = [BLOCKHASH];
let mintAccount: unknown = null;
// Shaped like the Solana JSON-RPC results the engine reads.
const rpc = (async (method: string, params: any[] = []) => {
  switch (method) {
    case "isBlockhashValid":
      return { value: validOn.includes(params[0]) };
    case "getAccountInfo":
      return { value: mintAccount };
    case "getMultipleAccounts":
      return { value: params[0].map(() => null) };
    case "getLatestBlockhash":
      return { value: { blockhash: BLOCKHASH } };
    case "getMinimumBalanceForRentExemption":
      return 2039280;
    case "getFeeForMessage":
      return { value: fee };
    case "sendTransaction":
      sent.push(params[0]);
      return "signature";
    case "getBalance":
      return { value: 1_500_000_000 };
    case "getTokenAccountsByOwner":
      return { value: [] };
    default:
      throw new Error(`unexpected ${method}`);
  }
}) as Rpc;

function network(): NetworkStorage {
  const items: Record<string, unknown> = {};
  return extensionNetwork({
    get: async (key) => ({ [key]: items[key] }),
    set: async (next) => void Object.assign(items, next),
    remove: async (key) => void delete items[key],
  });
}

/** Which network each call went to. */
const asked: Network[] = [];
const on = (name: Network): Rpc =>
  ((method: string, params?: unknown[]) => {
    asked.push(name);
    return rpc(method, params);
  }) as Rpc;

function wallet(
  storage: VaultStorage = memory<Envelope>(),
  sessionKeys?: SessionKeys,
  choice = network(),
  mainnet = false,
) {
  const time = { now: 1_000 };
  const engine = createEngine({
    session: new Wallet(),
    storage,
    network: choice,
    rpc: { devnet: on("devnet"), testnet: on("testnet"), mainnet: mainnet ? on("mainnet") : undefined },
    sessionKeys,
    now: () => time.now,
  });
  const replies: unknown[] = [];
  const send = createClient(async (request) => {
    const response = await engine.handle(request);
    replies.push(response);
    return response;
  });
  return { engine, send, storage, time, replies };
}

async function code(promise: Promise<unknown>) {
  return promise.then(
    () => "ok",
    (error) => error.code,
  );
}

describe("protocol", () => {
  it("creates, sends and confirms without a secret in any reply but the first phrase", async () => {
    const { send, replies } = wallet();
    const { phrase } = await send("onboarding_create_wallet", { password: PASSWORD });
    const { accounts } = await send("get_all_keypairs", {});
    expect(accounts).toHaveLength(1);
    expect(await send("get_wallet_assets_balance", {})).toEqual({ lamports: "1500000000", tokens: [] });
    const prepared = await send("prepare_transfer", { to: RECIPIENT, amount: "1000000" });
    expect(prepared.summary.fee).toBe("2500");
    expect(await send("confirm_transaction", { pending_id: prepared.pending_id })).toEqual({
      signature: "signature",
    });
    expect(sent).toHaveLength(1);
    const later = JSON.stringify(replies.slice(1));
    expect(later).not.toContain(phrase);
    expect(later).not.toMatch(/privkey|private/i);
  });

  it("rejects unknown commands and versions", async () => {
    const { engine } = wallet();
    for (const request of [
      { v: 1, id: 1, command: "toString", args: {} },
      { v: 2, id: 2, command: "get_status", args: {} },
    ]) {
      expect(await engine.handle(request)).toMatchObject({ ok: false, error: { code: "unknown_command" } });
    }
  });

  it("locks after inactivity", async () => {
    const { send, time } = wallet();
    await send("import_solana_wallet", { phrase: PHRASE, password: PASSWORD });
    time.now += AUTO_LOCK_SECONDS;
    expect((await send("get_status", {})).status).toBe("locked");
    expect(await code(send("get_all_keypairs", {}))).toBe("locked");
  });

  it("restores a stopped extension worker until auto-lock", async () => {
    const storage = memory<Envelope>();
    const keys = memory<{ key: string; expires: number }>();
    await wallet(storage, keys).send("import_solana_wallet", { phrase: PHRASE, password: PASSWORD });
    const restarted = wallet(storage, keys);
    expect((await restarted.send("get_status", {})).status).toBe("unlocked");
    await restarted.send("lock", {});
    expect((await wallet(storage, keys).send("get_status", {})).status).toBe("locked");
  });

  it("does not restart the idle clock when a worker comes back", async () => {
    const storage = memory<Envelope>();
    const keys = memory<{ key: string; expires: number }>();
    await wallet(storage, keys).send("import_solana_wallet", { phrase: PHRASE, password: PASSWORD });
    const restarted = wallet(storage, keys);
    restarted.time.now += AUTO_LOCK_SECONDS - 1;
    await restarted.engine.expire();
    restarted.time.now += 1;
    expect((await restarted.send("get_status", {})).status).toBe("locked");
  });

  it("does not replace a locked wallet", async () => {
    const { send } = wallet();
    await send("import_solana_wallet", { phrase: PHRASE, password: PASSWORD });
    await send("lock", {});
    expect(await code(send("onboarding_create_wallet", { password: PASSWORD }))).toBe("locked");
  });

  it("starts on devnet and remembers the choice", async () => {
    const storage = memory<Envelope>();
    const choice = network();
    const first = wallet(storage, undefined, choice);
    expect((await first.send("get_status", {})).network).toBe("devnet");
    await first.send("set_network", { network: "testnet" });
    expect((await wallet(storage, undefined, choice).send("get_status", {})).network).toBe("testnet");
    expect(await code(first.send("set_network", { network: "mainnet" as Network }))).toBe("invalid_input");
  });

  it("asks only the chosen network", async () => {
    const { send } = wallet();
    await send("import_solana_wallet", { phrase: PHRASE, password: PASSWORD });
    await send("set_network", { network: "testnet" });
    asked.length = 0;
    await send("get_wallet_assets_balance", {});
    const prepared = await send("prepare_transfer", { to: RECIPIENT, amount: "1000000" });
    expect(prepared.network).toBe("testnet");
    await send("confirm_transaction", { pending_id: prepared.pending_id });
    expect(new Set(asked)).toEqual(new Set(["testnet"]));
  });

  it("drops a prepared transfer when the network changes", async () => {
    const { send } = wallet();
    await send("import_solana_wallet", { phrase: PHRASE, password: PASSWORD });
    const prepared = await send("prepare_transfer", { to: RECIPIENT, amount: "1000000" });
    await send("set_network", { network: "testnet" });
    const before = sent.length;
    expect(await code(send("confirm_transaction", { pending_id: prepared.pending_id }))).toBe("expired");
    expect(sent).toHaveLength(before);
  });

  it("sends where it prepared, even if another tab changed the stored choice", async () => {
    const choice = network();
    const { send } = wallet(undefined, undefined, choice);
    await send("import_solana_wallet", { phrase: PHRASE, password: PASSWORD });
    const prepared = await send("prepare_transfer", { to: RECIPIENT, amount: "1000000" });
    await choice.set("testnet");
    asked.length = 0;
    await send("confirm_transaction", { pending_id: prepared.pending_id });
    expect(asked).toEqual(["devnet"]);
  });

  it("signs a site's transaction only if the named network knows its blockhash", async () => {
    const { send } = wallet();
    await send("import_solana_wallet", { phrase: PHRASE, password: PASSWORD });
    const { accounts } = await send("get_all_keypairs", {});
    const account = accounts[0].pubkey;
    const { transaction } = await send("build_transfer", { from: account, to: RECIPIENT, amount: "1000000" });
    const request = { transaction, account, network: "devnet" as Network };

    const prepared = await send("prepare_site_transaction", request);
    expect(prepared.network).toBe("devnet");

    // Made for another network and labelled devnet.
    validOn = [];
    expect(await code(send("prepare_site_transaction", request))).toBe("rejected");
    validOn = [BLOCKHASH];
  });

  it("refuses a network it does not know instead of using the chosen one", async () => {
    const { send } = wallet();
    await send("import_solana_wallet", { phrase: PHRASE, password: PASSWORD });
    const request = { transaction: "AA==", account: "x", network: "nowhere" as Network };
    expect(await code(send("prepare_site_transaction", request))).toBe("invalid_input");
  });

  it("refuses a token that takes its own fee, and sends one that takes none", async () => {
    const { send } = wallet();
    await send("import_solana_wallet", { phrase: PHRASE, password: PASSWORD });
    const fee = (points: number, maximumFee: number) => ({ transferFeeBasisPoints: points, maximumFee });
    const mint = (older: object, newer: object) => ({
      owner: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
      data: {
        parsed: {
          info: {
            decimals: 6,
            extensions: [
              { extension: "transferFeeConfig", state: { olderTransferFee: older, newerTransferFee: newer } },
            ],
          },
        },
      },
    });
    const { accounts } = await send("get_all_keypairs", {});
    // A token goes to a wallet's token account, so the recipient has to be an ordinary wallet.
    const input = { to: accounts[0].pubkey, amount: "1000000", mint: "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo" };

    mintAccount = mint(fee(0, 0), fee(100, 5000));
    expect(await code(send("prepare_transfer", input))).toBe("invalid_input");
    mintAccount = mint(fee(0, 0), fee(0, 0));
    expect((await send("prepare_transfer", input)).summary.received).toBe("997500");
    mintAccount = null;
  });

  it("shows no transfer when the network gives no fee", async () => {
    const { send } = wallet();
    await send("import_solana_wallet", { phrase: PHRASE, password: PASSWORD });
    fee = null;
    expect(await code(send("prepare_transfer", { to: RECIPIENT, amount: "1000000" }))).toBe("network");
    fee = 5000;
  });

  it("offers mainnet only to a shell that gives it an RPC", async () => {
    const storage = memory<Envelope>();
    const choice = network();
    const without = wallet(storage, undefined, choice);
    expect((await without.send("get_status", {})).networks).toEqual(["devnet", "testnet"]);
    expect(await code(without.send("set_network", { network: "mainnet" }))).toBe("invalid_input");

    const offering = wallet(storage, undefined, choice, true);
    expect((await offering.send("get_status", {})).networks).toEqual(["devnet", "testnet", "mainnet"]);
    expect((await offering.send("get_status", {})).network).toBe("devnet");
    await offering.send("set_network", { network: "mainnet" });
    expect((await offering.send("get_status", {})).network).toBe("mainnet");
    // A stored choice this build doesn't offer.
    expect((await without.send("get_status", {})).network).toBe("devnet");
  });

  it("asks only mainnet once it is chosen", async () => {
    const { send } = wallet(undefined, undefined, network(), true);
    await send("import_solana_wallet", { phrase: PHRASE, password: PASSWORD });
    await send("set_network", { network: "mainnet" });
    asked.length = 0;
    const prepared = await send("prepare_transfer", { to: RECIPIENT, amount: "1000000" });
    await send("confirm_transaction", { pending_id: prepared.pending_id });
    expect(prepared.network).toBe("mainnet");
    expect(new Set(asked)).toEqual(new Set(["mainnet"]));
  });
});
