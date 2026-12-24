//! The encrypted vault. The format is fixed by `.agents/specs/browser-wallet/spec.md`.

use {
    argon2::{Algorithm, Argon2, Params, Version},
    base64::{engine::general_purpose::STANDARD, Engine},
    chacha20poly1305::{
        aead::{Aead, KeyInit, Payload},
        XChaCha20Poly1305, XNonce,
    },
    serde::{Deserialize, Serialize},
    zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing},
};

pub const ENVELOPE_VERSION: u8 = 1;
pub const MIN_PASSWORD_LENGTH: usize = 10;
pub const KDF_MEMORY_KIB: u32 = 65_536;
pub const KDF_ITERATIONS: u32 = 3;
pub const KDF_PARALLELISM: u32 = 1;

// Accepted on read. A stored envelope must not be able to weaken the key or
// exhaust memory.
const MEMORY_RANGE: std::ops::RangeInclusive<u32> = 19_456..=1_048_576;
const ITERATION_RANGE: std::ops::RangeInclusive<u32> = 2..=10;
const SALT_BYTES: usize = 16;
const NONCE_BYTES: usize = 24;
const KEY_BYTES: usize = 32;
const AAD_DOMAIN: &[u8] = b"notwallet-vault";

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum VaultError {
    #[error("The password needs at least {MIN_PASSWORD_LENGTH} characters")]
    WeakPassword,
    #[error("The stored wallet is not in a supported format")]
    Unsupported,
    /// A wrong password and an altered vault are deliberately indistinguishable.
    #[error("Could not unlock the wallet")]
    Unlock,
    #[error("Encryption failed")]
    Internal,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Kdf {
    pub m: u32,
    pub t: u32,
    pub p: u32,
    pub salt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Envelope {
    pub v: u8,
    pub kdf: Kdf,
    pub nonce: String,
    pub ciphertext: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Zeroize)]
#[serde(rename_all = "lowercase")]
pub enum Origin {
    Created,
    Imported,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Zeroize, ZeroizeOnDrop)]
pub struct Seed {
    pub id: String,
    pub phrase: String,
    pub origin: Origin,
    /// Unix seconds, supplied by the caller.
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Zeroize)]
pub struct Account {
    pub id: String,
    pub seed_id: String,
    pub index: u32,
    pub name: String,
}

/// Everything the vault protects. Private keys are derived when needed and
/// never stored.
#[derive(Default, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Contents {
    pub seeds: Vec<Seed>,
    pub accounts: Vec<Account>,
    pub active: Option<String>,
}

/// The key derived from the password, with the parameters that produced it.
pub struct VaultKey {
    kdf: Kdf,
    key: Zeroizing<[u8; KEY_BYTES]>,
}

impl VaultKey {
    /// A key for a new vault, with a fresh salt.
    pub fn create(password: &str) -> Result<Self, VaultError> {
        if password.chars().count() < MIN_PASSWORD_LENGTH {
            return Err(VaultError::WeakPassword);
        }
        let salt = random::<SALT_BYTES>()?;
        Self::derive(
            password,
            Kdf {
                m: KDF_MEMORY_KIB,
                t: KDF_ITERATIONS,
                p: KDF_PARALLELISM,
                salt: STANDARD.encode(salt),
            },
        )
    }

    /// The key for an existing vault.
    pub fn for_envelope(password: &str, envelope: &Envelope) -> Result<Self, VaultError> {
        check(envelope)?;
        Self::derive(password, envelope.kdf.clone())
    }

    fn derive(password: &str, kdf: Kdf) -> Result<Self, VaultError> {
        let salt = decode(&kdf.salt)?;
        let params = Params::new(kdf.m, kdf.t, kdf.p, Some(KEY_BYTES))
            .map_err(|_| VaultError::Unsupported)?;
        let mut key = Zeroizing::new([0u8; KEY_BYTES]);
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
            .hash_password_into(password.as_bytes(), &salt, key.as_mut())
            .map_err(|_| VaultError::Unsupported)?;
        Ok(Self { kdf, key })
    }

    /// The raw key, for holding in memory-only session storage.
    pub fn export(&self) -> Zeroizing<String> {
        Zeroizing::new(STANDARD.encode(self.key.as_ref()))
    }

    /// Rebuilds a key from [`VaultKey::export`].
    pub fn import(exported: &str, envelope: &Envelope) -> Result<Self, VaultError> {
        check(envelope)?;
        let bytes = Zeroizing::new(decode(exported)?);
        let key: [u8; KEY_BYTES] = bytes
            .as_slice()
            .try_into()
            .map_err(|_| VaultError::Unsupported)?;
        Ok(Self {
            kdf: envelope.kdf.clone(),
            key: Zeroizing::new(key),
        })
    }

    pub fn seal(&self, contents: &Contents) -> Result<Envelope, VaultError> {
        let plaintext =
            Zeroizing::new(serde_json::to_vec(contents).map_err(|_| VaultError::Internal)?);
        let nonce = random::<NONCE_BYTES>()?;
        let ciphertext = XChaCha20Poly1305::new(self.key.as_ref().into())
            .encrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: &plaintext,
                    aad: &associated_data(ENVELOPE_VERSION, &self.kdf)?,
                },
            )
            .map_err(|_| VaultError::Internal)?;
        Ok(Envelope {
            v: ENVELOPE_VERSION,
            kdf: self.kdf.clone(),
            nonce: STANDARD.encode(nonce),
            ciphertext: STANDARD.encode(ciphertext),
        })
    }

    pub fn open(&self, envelope: &Envelope) -> Result<Contents, VaultError> {
        check(envelope)?;
        let nonce = decode(&envelope.nonce)?;
        if nonce.len() != NONCE_BYTES {
            return Err(VaultError::Unsupported);
        }
        let ciphertext = decode(&envelope.ciphertext)?;
        let plaintext = XChaCha20Poly1305::new(self.key.as_ref().into())
            .decrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: &ciphertext,
                    aad: &associated_data(envelope.v, &envelope.kdf)?,
                },
            )
            .map(Zeroizing::new)
            .map_err(|_| VaultError::Unlock)?;
        serde_json::from_slice(&plaintext).map_err(|_| VaultError::Unsupported)
    }
}

/// A random 128-bit id, as hex.
pub fn new_id() -> Result<String, VaultError> {
    Ok(random::<16>()?
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn check(envelope: &Envelope) -> Result<(), VaultError> {
    let kdf = &envelope.kdf;
    let supported = envelope.v == ENVELOPE_VERSION
        && MEMORY_RANGE.contains(&kdf.m)
        && ITERATION_RANGE.contains(&kdf.t)
        && kdf.p == KDF_PARALLELISM;
    supported.then_some(()).ok_or(VaultError::Unsupported)
}

fn associated_data(version: u8, kdf: &Kdf) -> Result<Vec<u8>, VaultError> {
    let mut data = AAD_DOMAIN.to_vec();
    data.push(version);
    for value in [kdf.m, kdf.t, kdf.p] {
        data.extend_from_slice(&value.to_le_bytes());
    }
    data.extend_from_slice(&decode(&kdf.salt)?);
    Ok(data)
}

fn decode(value: &str) -> Result<Vec<u8>, VaultError> {
    STANDARD.decode(value).map_err(|_| VaultError::Unsupported)
}

fn random<const N: usize>() -> Result<[u8; N], VaultError> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).map_err(|_| VaultError::Internal)?;
    Ok(bytes)
}
