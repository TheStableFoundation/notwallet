// What is persisted: the encrypted envelope, and which network is chosen.

import { isNetwork, type Network } from "./protocol";

export type Envelope = {
  v: number;
  kdf: { m: number; t: number; p: number; salt: string };
  nonce: string;
  ciphertext: string;
};

export type VaultStorage = {
  get(): Promise<Envelope | null>;
  /**
   * Replaces the envelope only if the stored one still has `expected` as its
   * nonce (null: nothing stored). Another tab may have written since.
   */
  set(envelope: Envelope, expected: string | null): Promise<void>;
  clear(): Promise<void>;
};

/** The chosen network. Not secret, and kept apart from the vault. */
export type NetworkStorage = {
  get(): Promise<Network>;
  set(network: Network): Promise<void>;
};

/** No choice yet means devnet, where every wallet started. */
const chosen = (value: unknown): Network => (isNetwork(value) ? value : "devnet");

/** Memory-only storage that outlives an idle extension worker. */
export type SessionKeys = {
  get(): Promise<{ key: string; expires: number } | null>;
  set(value: { key: string; expires: number }): Promise<void>;
  clear(): Promise<void>;
};

export class StaleVault extends Error {}

function check(stored: Envelope | null | undefined, expected: string | null) {
  if ((stored?.nonce ?? null) !== expected) throw new StaleVault("The wallet changed elsewhere.");
}

const DATABASE = "notwallet";
const STORE = "vault";
const KEY = "envelope";
const NETWORK_KEY = "network";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function database(factory: IDBFactory) {
  const open = () => {
    const req = factory.open(DATABASE, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    return request(req);
  };
  const run = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>) => {
    const db = await open();
    try {
      const transaction = db.transaction(STORE, mode);
      const done = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = transaction.onerror = () => reject(transaction.error);
      });
      const result = await request(work(transaction.objectStore(STORE)));
      await done;
      return result;
    } finally {
      db.close();
    }
  };
  return { open, run };
}

export function indexedDbNetwork(factory: IDBFactory = indexedDB): NetworkStorage {
  const { run } = database(factory);
  return {
    get: async () => chosen(await run("readonly", (s) => s.get(NETWORK_KEY))),
    set: async (network) => void (await run("readwrite", (s) => s.put(network, NETWORK_KEY))),
  };
}

export function indexedDbStorage(factory: IDBFactory = indexedDB): VaultStorage {
  const { open, run } = database(factory);
  return {
    get: async () => (await run("readonly", (s) => s.get(KEY))) ?? null,
    // Read and write share one transaction, so the check can't be raced.
    async set(envelope, expected) {
      const db = await open();
      try {
        await new Promise<void>((resolve, reject) => {
          const transaction = db.transaction(STORE, "readwrite");
          const store = transaction.objectStore(STORE);
          let stale: unknown;
          const read = store.get(KEY);
          read.onsuccess = () => {
            try {
              check(read.result, expected);
              store.put(envelope, KEY);
            } catch (error) {
              stale = error;
              transaction.abort();
            }
          };
          transaction.oncomplete = () => resolve();
          transaction.onabort = () => reject(stale ?? transaction.error);
        });
      } finally {
        db.close();
      }
    },
    clear: async () => void (await run("readwrite", (s) => s.delete(KEY))),
  };
}

/** The subset of `chrome.storage.StorageArea` used here. */
export type StorageArea = {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
};

function area<T>(storage: StorageArea, key: string) {
  return {
    get: async () => ((await storage.get(key))[key] as T | undefined) ?? null,
    set: (value: T) => storage.set({ [key]: value }),
    clear: () => storage.remove(key),
  };
}

/** The extension has one background worker, so check-then-write is enough. */
export function extensionStorage(local: StorageArea): VaultStorage {
  const vault = area<Envelope>(local, KEY);
  return {
    ...vault,
    async set(envelope, expected) {
      check(await vault.get(), expected);
      await vault.set(envelope);
    },
  };
}
export function extensionNetwork(local: StorageArea): NetworkStorage {
  const choice = area<string>(local, NETWORK_KEY);
  return { get: async () => chosen(await choice.get()), set: choice.set };
}

export const extensionSessionKeys = (session: StorageArea): SessionKeys =>
  area<{ key: string; expires: number }>(session, "key");
