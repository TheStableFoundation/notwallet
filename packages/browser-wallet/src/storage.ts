// Only the encrypted envelope is ever persisted.

export type Envelope = {
  v: number;
  kdf: { m: number; t: number; p: number; salt: string };
  nonce: string;
  ciphertext: string;
};

export type VaultStorage = {
  get(): Promise<Envelope | null>;
  set(envelope: Envelope): Promise<void>;
  clear(): Promise<void>;
};

/** Memory-only storage that outlives an idle extension worker. */
export type SessionKeys = {
  get(): Promise<{ key: string; expires: number } | null>;
  set(value: { key: string; expires: number }): Promise<void>;
  clear(): Promise<void>;
};

const DATABASE = "notwallet";
const STORE = "vault";
const KEY = "envelope";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function indexedDbStorage(factory: IDBFactory = indexedDB): VaultStorage {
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
  return {
    get: async () => (await run("readonly", (s) => s.get(KEY))) ?? null,
    set: async (envelope) => void (await run("readwrite", (s) => s.put(envelope, KEY))),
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

export const extensionStorage = (local: StorageArea): VaultStorage => area<Envelope>(local, KEY);
export const extensionSessionKeys = (session: StorageArea): SessionKeys =>
  area<{ key: string; expires: number }>(session, "key");
