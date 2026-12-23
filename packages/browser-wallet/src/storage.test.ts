import { readFileSync } from "node:fs";
import { IDBFactory } from "fake-indexeddb";
import { beforeAll, expect, it } from "vitest";
import initWasm, { Wallet } from "../wasm/smbcloud_wallet_wasm.js";
import { createEngine } from "./engine";
import { indexedDbStorage } from "./storage";

const PHRASE = `${"abandon ".repeat(11)}about`;

beforeAll(async () => {
  await initWasm({ module_or_path: readFileSync(new URL("../wasm/smbcloud_wallet_wasm_bg.wasm", import.meta.url)) });
});

it("persists only the encrypted envelope", async () => {
  const storage = indexedDbStorage(new IDBFactory());
  const engine = createEngine({
    session: new Wallet(),
    storage,
    rpc: async () => {
      throw new Error("no network expected");
    },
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
