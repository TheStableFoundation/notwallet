use smbcloud_wallet_keys::vault::{
    Account, Contents, Envelope, Origin, Seed, VaultError, VaultKey, KDF_ITERATIONS, KDF_MEMORY_KIB,
};

const PASSWORD: &str = "correct horse battery";
const PHRASE: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

fn contents() -> Contents {
    Contents {
        seeds: vec![Seed {
            id: "s".into(),
            phrase: PHRASE.into(),
            origin: Origin::Imported,
            created_at: 1,
        }],
        accounts: vec![Account {
            id: "a".into(),
            seed_id: "s".into(),
            index: 0,
            name: "Account 0".into(),
        }],
        active: Some("a".into()),
    }
}

fn sealed() -> Envelope {
    VaultKey::create(PASSWORD)
        .unwrap()
        .seal(&contents())
        .unwrap()
}

fn open(password: &str, envelope: &Envelope) -> Result<Contents, VaultError> {
    VaultKey::for_envelope(password, envelope)?.open(envelope)
}

/// Flips a base64 character without breaking the encoding.
fn flip(value: &str) -> String {
    let mut chars: Vec<char> = value.chars().collect();
    chars[0] = if chars[0] == 'A' { 'B' } else { 'A' };
    chars.into_iter().collect()
}

#[test]
fn opens_with_the_password_and_uses_the_specified_cost() {
    let envelope = sealed();
    assert!(open(PASSWORD, &envelope).unwrap() == contents());
    assert_eq!(
        (envelope.kdf.m, envelope.kdf.t),
        (KDF_MEMORY_KIB, KDF_ITERATIONS)
    );
}

#[test]
fn nothing_readable_is_in_the_envelope() {
    let json = serde_json::to_string(&sealed()).unwrap();
    assert!(!json.contains("abandon"));
    assert!(!json.contains("Account"));
}

#[test]
fn refuses_a_wrong_password() {
    assert!(open("not the password", &sealed()) == Err(VaultError::Unlock));
}

#[test]
fn refuses_any_altered_field() {
    let envelope = sealed();
    let mut altered = vec![envelope.clone(); 5];
    altered[0].ciphertext = flip(&envelope.ciphertext);
    altered[1].nonce = flip(&envelope.nonce);
    altered[2].kdf.salt = flip(&envelope.kdf.salt);
    altered[3].kdf.t += 1;
    altered[4].kdf.m += 1;
    for envelope in altered {
        assert!(open(PASSWORD, &envelope) == Err(VaultError::Unlock));
    }
}

#[test]
fn refuses_parameters_outside_the_accepted_range() {
    let envelope = sealed();
    let mut altered = vec![envelope.clone(); 4];
    altered[0].v = 2;
    altered[1].kdf.m = 1024;
    altered[2].kdf.m = u32::MAX;
    altered[3].kdf.t = 1;
    for envelope in altered {
        assert!(open(PASSWORD, &envelope) == Err(VaultError::Unsupported));
    }
}

#[test]
fn every_write_uses_a_new_nonce() {
    let key = VaultKey::create(PASSWORD).unwrap();
    let first = key.seal(&contents()).unwrap();
    let second = key.seal(&contents()).unwrap();
    assert_ne!(first.nonce, second.nonce);
}

#[test]
fn an_exported_key_opens_the_vault() {
    let key = VaultKey::create(PASSWORD).unwrap();
    let envelope = key.seal(&contents()).unwrap();
    let imported = VaultKey::import(&key.export(), &envelope).unwrap();
    assert!(imported.open(&envelope).unwrap() == contents());
}

#[test]
fn refuses_a_short_password() {
    assert!(VaultKey::create("123456789").err() == Some(VaultError::WeakPassword));
}
