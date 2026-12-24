use {
    smbcloud_wallet_tx::{
        message::{parse_transaction, sign, sign_off_chain, MessageError},
        programs::{associated_token_address, ASSOCIATED_TOKEN, TOKEN},
        transfer::{build, fee_split, Request, Token, TransferError, TREASURY},
        Address,
    },
    solana_keypair::Keypair,
    solana_signer::Signer,
    solana_system_interface::instruction,
    std::str::FromStr,
};

const RECIPIENT: &str = "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk";
const MINT: &str = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const BLOCKHASH: &str = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";

fn keypair() -> Keypair {
    Keypair::new_from_array([7; 32])
}

fn request(amount: u64) -> Request {
    Request {
        from: keypair().pubkey().to_string(),
        to: RECIPIENT.into(),
        amount,
        token: None,
        recipient_owner: None,
        blockhash: BLOCKHASH.into(),
        token_account_rent: 2_039_280,
    }
}

fn token(exists: bool) -> Token {
    Token {
        mint: MINT.into(),
        decimals: 6,
        program: TOKEN.to_string(),
        recipient_has_account: exists,
        treasury_has_account: exists,
    }
}

#[test]
fn takes_a_quarter_percent_out_of_the_amount() {
    assert_eq!(fee_split(1_000_000_000), (997_500_000, 2_500_000));
    assert_eq!(fee_split(399), (399, 0));
    assert_eq!(fee_split(u64::MAX).0 + fee_split(u64::MAX).1, u64::MAX);
}

/// The instructions the native app sends for the same input.
#[test]
fn sol_transfer_matches_the_native_instructions() {
    let from = keypair().pubkey();
    let to = Address::from_str(RECIPIENT).unwrap();
    let transfer = build(&request(1_000_000_000)).unwrap();
    let message = transfer.message;
    let expected = [
        instruction::transfer(&from, &TREASURY, 2_500_000),
        instruction::transfer(&from, &to, 997_500_000),
    ];
    let keys = message.static_account_keys();
    assert_eq!(message.instructions().len(), expected.len());
    for (compiled, expected) in message.instructions().iter().zip(&expected) {
        assert_eq!(
            keys[usize::from(compiled.program_id_index)],
            expected.program_id
        );
        assert_eq!(compiled.data, expected.data);
        let accounts: Vec<Address> = compiled
            .accounts
            .iter()
            .map(|&i| keys[usize::from(i)])
            .collect();
        let wanted: Vec<Address> = expected.accounts.iter().map(|a| a.pubkey).collect();
        assert_eq!(accounts, wanted);
    }
    assert_eq!(transfer.summary.received, 997_500_000);
}

#[test]
fn token_transfer_uses_associated_accounts_and_reports_rent() {
    let mut request = request(10_000_000);
    request.token = Some(token(false));
    let transfer = build(&request).unwrap();
    let keys = transfer.message.static_account_keys();
    let mint = Address::from_str(MINT).unwrap();
    for owner in [TREASURY, Address::from_str(RECIPIENT).unwrap()] {
        assert!(keys.contains(&associated_token_address(&owner, &mint, &TOKEN)));
    }
    assert!(keys.contains(&ASSOCIATED_TOKEN));
    assert_eq!(transfer.message.instructions().len(), 4);
    assert_eq!(transfer.summary.account_rent, 2 * 2_039_280);

    request.token = Some(token(true));
    let transfer = build(&request).unwrap();
    assert_eq!(transfer.message.instructions().len(), 2);
    assert_eq!(transfer.summary.account_rent, 0);
}

#[test]
fn refuses_bad_input() {
    assert_eq!(build(&request(0)).err(), Some(TransferError::ZeroAmount));
    let mut bad = request(1);
    bad.to = "not an address".into();
    assert_eq!(build(&bad).err(), Some(TransferError::InvalidAddress));
    let mut to_token_account = request(1);
    to_token_account.recipient_owner = Some(TOKEN.to_string());
    assert_eq!(
        build(&to_token_account).err(),
        Some(TransferError::RecipientIsTokenAccount)
    );
}

#[test]
fn signs_exactly_the_summarised_message() {
    let message = build(&request(1_000)).unwrap().message;
    let signed = sign(message.clone(), &keypair()).unwrap();
    assert_eq!(parse_transaction(&signed).unwrap(), message);
    assert_eq!(
        sign(message, &Keypair::new_from_array([8; 32])),
        Err(MessageError::WrongSigner)
    );
}

#[test]
fn refuses_to_sign_a_transaction_as_text() {
    let message = build(&request(1_000)).unwrap().message;
    assert_eq!(
        sign_off_chain(&message.serialize(), &keypair()),
        Err(MessageError::LooksLikeTransaction)
    );
    assert!(sign_off_chain(b"Sign in to example.com", &keypair()).is_ok());
}
