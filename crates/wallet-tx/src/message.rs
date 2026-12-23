//! Signing. The bytes signed are the bytes that were summarised.

use {
    base64::{engine::general_purpose::STANDARD, Engine},
    solana_keypair::Keypair,
    solana_message::VersionedMessage,
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
};

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum MessageError {
    #[error("Not a Solana transaction")]
    NotATransaction,
    #[error("This transaction needs a different signer")]
    WrongSigner,
    #[error("That message is a transaction, so it can't be signed as text")]
    LooksLikeTransaction,
}

/// Parses a base64 wire transaction and returns its message.
pub fn parse_transaction(base64_transaction: &str) -> Result<VersionedMessage, MessageError> {
    let bytes = STANDARD
        .decode(base64_transaction)
        .map_err(|_| MessageError::NotATransaction)?;
    let transaction: VersionedTransaction =
        bincode::deserialize(&bytes).map_err(|_| MessageError::NotATransaction)?;
    // bincode ignores trailing bytes, so compare the re-encoding.
    if bincode::serialize(&transaction).ok().as_deref() != Some(bytes.as_slice()) {
        return Err(MessageError::NotATransaction);
    }
    Ok(transaction.message)
}

/// Signs a message whose only required signer is `keypair`, returning the
/// base64 wire transaction.
pub fn sign(message: VersionedMessage, keypair: &Keypair) -> Result<String, MessageError> {
    let only_signer = message.header().num_required_signatures == 1
        && message.static_account_keys().first() == Some(&keypair.pubkey());
    if !only_signer {
        return Err(MessageError::WrongSigner);
    }
    let transaction = VersionedTransaction {
        signatures: vec![keypair.sign_message(&message.serialize())],
        message,
    };
    let bytes = bincode::serialize(&transaction).map_err(|_| MessageError::NotATransaction)?;
    Ok(STANDARD.encode(bytes))
}

/// Signs arbitrary bytes for a site, refusing anything that would also be a
/// valid transaction signature.
pub fn sign_off_chain(bytes: &[u8], keypair: &Keypair) -> Result<String, MessageError> {
    let parses = bincode::deserialize::<VersionedMessage>(bytes)
        .is_ok_and(|message| message.serialize() == bytes);
    if parses {
        return Err(MessageError::LooksLikeTransaction);
    }
    Ok(keypair.sign_message(bytes).to_string())
}
