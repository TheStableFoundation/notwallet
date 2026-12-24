// Base58, 32 to 44 characters: the shape of a Solana address.
export const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const isSolanaAddress = (value: unknown): value is string =>
  typeof value === "string" && SOLANA_ADDRESS.test(value);
