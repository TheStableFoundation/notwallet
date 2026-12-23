use {smbcloud_wallet_keys::derive_keypair::derive_keypair_default, solana_signer::Signer};

const PHRASE: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

fn address(account: u32) -> String {
    derive_keypair_default(PHRASE, account)
        .unwrap()
        .pubkey()
        .to_string()
}

/// m/44'/501'/0'/0', the path other Solana wallets use.
#[test]
fn derives_the_standard_address() {
    assert_eq!(address(0), "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk");
}

#[test]
fn accounts_differ() {
    assert_ne!(address(0), address(1));
}
