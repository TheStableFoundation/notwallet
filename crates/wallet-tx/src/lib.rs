//! Builds and checks Solana transactions. No networking: the caller fetches
//! chain data and passes it in. Rules are in
//! `.agents/specs/browser-wallet/spec.md`.

pub mod amount;
pub mod describe;
pub mod message;
pub mod programs;
pub mod swap;
pub mod transfer;

pub use solana_address::Address;
