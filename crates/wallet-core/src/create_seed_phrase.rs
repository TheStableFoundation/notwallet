use {
    bip39::{Language, Mnemonic},
    log::debug,
};

/// Entropy for the longest phrase BIP-39 allows (24 words = 256 bits).
const MAX_ENTROPY_BYTES: usize = 32;

pub fn create_seed_phrase(
    language: Option<Language>,
    length: Option<usize>,
) -> Result<Mnemonic, String> {
    debug!("Starting Solana wallet creation");

    let language = language.unwrap_or(Language::English);
    let length = length.unwrap_or(12);

    // BIP-39: every 3 words carry 32 bits of entropy. from_entropy_in rejects
    // lengths that aren't 12, 15, 18, 21 or 24 words.
    let entropy_len = length / 3 * 4;
    if length % 3 != 0 || entropy_len > MAX_ENTROPY_BYTES {
        return Err(format!(
            "Mnemonic generation failed: BadWordCount({})",
            length
        ));
    }

    // Entropy comes straight from the OS CSPRNG rather than bip39's `rand`
    // feature, which drags in rand 0.7.
    let mut entropy = [0u8; MAX_ENTROPY_BYTES];
    getrandom::fill(&mut entropy[..entropy_len])
        .map_err(|e| format!("Mnemonic generation failed: {:?}", e))?;

    Mnemonic::from_entropy_in(language, &entropy[..entropy_len])
        .map_err(|e| format!("Mnemonic generation failed: {:?}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_every_valid_length() {
        for words in [12, 15, 18, 21, 24] {
            let mnemonic = create_seed_phrase(None, Some(words)).unwrap();
            assert_eq!(mnemonic.word_count(), words);
        }
    }

    #[test]
    fn rejects_invalid_lengths() {
        for words in [0, 11, 13, 27, 30] {
            assert!(create_seed_phrase(None, Some(words)).is_err());
        }
    }

    #[test]
    fn phrases_differ() {
        let a = create_seed_phrase(None, None).unwrap();
        let b = create_seed_phrase(None, None).unwrap();
        assert_ne!(a.to_string(), b.to_string());
    }
}
