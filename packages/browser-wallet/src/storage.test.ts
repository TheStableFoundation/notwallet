import { readFileSync } from "node:fs";
import { IDBFactory } from "fake-indexeddb";
import { beforeAll, expect, it } from "vitest";
import initWasm, { Wallet } from "../wasm/smbcloud_wallet_wasm.js";
import { createEngine } from "./engine";
import type { Rpc } from "./rpc";
import { indexedDbNetwork, indexedDbStorage } from "./storage";

const PHRASE = `${"abandon ".repeat(11)}about`;

const offline = (async () => {
  throw new Error("no network expected");
}) as Rpc;
const rpc = { devnet: offline, testnet: offline };

beforeAll(async () => {
  await initWasm({ module_or_path: readFileSync(new URL("../wasm/smbcloud_wallet_wasm_bg.wasm", import.meta.url)) });
});

it("persists only the encrypted envelope", async () => {
  const database = new IDBFactory();
  const storage = indexedDbStorage(database);
  const engine = createEngine({
    session: new Wallet(),
    storage,
    network: indexedDbNetwork(database),
    rpc,
  });
  const reply = await engine.handle({
    v: 1,
    id: 1,
    command: "import_solana_wallet",
    args: { phrase: PHRASE, password: "correct horse battery" },
  });
  expect(reply.ok).toBe(true);

  const stored = (await storage.get())!;
  expect(Object.keys(stored).sort()).toEqual(["ciphertext", "kdf", "nonce", "v"]);
  expect(JSON.stringify(stored)).not.toMatch(/abandon|Account/);

  await engine.handle({ v: 1, id: 2, command: "destroy_all_wallets", args: {} });
  expect(await storage.get()).toBeNull();
});

it("never overwrites a vault another tab has changed", async () => {
  const database = new IDBFactory();
  const tab = () => {
    const engine = createEngine({
      session: new Wallet(),
      storage: indexedDbStorage(database),
      network: indexedDbNetwork(database),
      rpc,
    });
    let id = 0;
    return (command: string, args: object = {}) => engine.handle({ v: 1, id: ++id, command, args });
  };
  const password = "correct horse battery";
  const first = tab();
  const second = tab();
  await first("import_solana_wallet", { phrase: PHRASE, password });
  await second("unlock", { password });
  const seed = ((await first("get_all_keypairs")) as any).result.accounts[0].seed_id;
  await first("derive_next_keypair", { seed_id: seed });

  // The second tab's copy is stale, so it locks instead of writing over it.
  expect(await second("derive_next_keypair", { seed_id: seed })).toMatchObject({
    ok: false,
    error: { code: "locked" },
  });
  await second("unlock", { password });
  expect(((await second("get_all_keypairs")) as any).result.accounts).toHaveLength(2);
});

it("keeps the network choice apart from the vault", async () => {
  const database = new IDBFactory();
  const network = indexedDbNetwork(database);
  expect(await network.get()).toBe("devnet");
  await network.set("testnet");
  expect(await indexedDbNetwork(database).get()).toBe("testnet");
  expect(await indexedDbStorage(database).get()).toBeNull();
});
