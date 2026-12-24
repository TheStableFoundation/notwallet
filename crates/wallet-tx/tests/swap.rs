//! Hand-built transactions. Recorded Jupiter responses are still needed: see
//! open item 6 in the browser wallet spec.

use {
    base64::{engine::general_purpose::STANDARD, Engine},
    smbcloud_wallet_tx::{
        programs::{
            associated_token_address, create_associated_token_account, JUPITER_V6, SYSTEM, TOKEN,
            WRAPPED_SOL_MINT,
        },
        swap::{check_message, check_simulation, AccountChange, Quote, RawAccount, SwapError},
        Address,
    },
    solana_hash::Hash,
    solana_instruction::{AccountMeta, Instruction},
    solana_message::{legacy::Message, VersionedMessage},
    solana_system_interface::instruction,
    std::{collections::HashMap, str::FromStr},
};

const USDC: &str = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USER: Address = Address::new_from_array([1; 32]);
const OTHER: Address = Address::new_from_array([2; 32]);

fn quote() -> Quote {
    Quote {
        input_mint: WRAPPED_SOL_MINT.to_string(),
        output_mint: USDC.into(),
        in_amount: 1_000_000_000,
        min_out: 100_000_000,
    }
}

fn jupiter() -> Instruction {
    Instruction {
        program_id: JUPITER_V6,
        accounts: vec![AccountMeta::new(USER, true)],
        data: vec![9, 9],
    }
}

fn check(extra: Instruction) -> Result<(), SwapError> {
    check_instructions(&[extra, jupiter()])
}

fn check_instructions(instructions: &[Instruction]) -> Result<(), SwapError> {
    let message = VersionedMessage::Legacy(Message::new_with_blockhash(
        instructions,
        Some(&USER),
        &Hash::default(),
    ));
    check_message(&message, &USER, &quote(), &HashMap::new())
}

fn compute(tag: u8, value: &[u8]) -> Instruction {
    let mut data = vec![tag];
    data.extend_from_slice(value);
    Instruction {
        program_id: Address::from_str("ComputeBudget111111111111111111111111111111").unwrap(),
        accounts: vec![],
        data,
    }
}

fn token_instruction(tag: u8, accounts: Vec<AccountMeta>) -> Instruction {
    Instruction {
        program_id: TOKEN,
        accounts,
        data: vec![tag],
    }
}

#[test]
fn accepts_a_wrap_swap_and_unwrap() {
    let wrapped = associated_token_address(&USER, &WRAPPED_SOL_MINT, &TOKEN);
    let close = token_instruction(
        9,
        vec![
            AccountMeta::new(wrapped, false),
            AccountMeta::new(USER, false),
            AccountMeta::new_readonly(USER, true),
        ],
    );
    assert_eq!(
        check_instructions(&[
            compute(2, &200_000u32.to_le_bytes()),
            compute(3, &1_000u64.to_le_bytes()),
            create_associated_token_account(&USER, &USER, &WRAPPED_SOL_MINT, &TOKEN),
            instruction::transfer(&USER, &wrapped, 1_000_000_000),
            token_instruction(17, vec![AccountMeta::new(wrapped, false)]),
            jupiter(),
            close,
        ]),
        Ok(())
    );
}

#[test]
fn rule_1_refuses_another_signer() {
    let mut extra = jupiter();
    extra.accounts.push(AccountMeta::new(OTHER, true));
    assert_eq!(check(extra), Err(SwapError::Signers));
}

#[test]
fn rule_2_refuses_an_unknown_program() {
    let mut extra = jupiter();
    extra.program_id = OTHER;
    assert_eq!(check(extra), Err(SwapError::Program));
}

#[test]
fn rule_3_refuses_sol_and_rent_going_elsewhere() {
    assert_eq!(
        check(instruction::transfer(&USER, &OTHER, 1)),
        Err(SwapError::Transfer)
    );
    let wrapped = associated_token_address(&USER, &WRAPPED_SOL_MINT, &TOKEN);
    assert_eq!(
        check(instruction::transfer(&USER, &wrapped, 1_000_000_001)),
        Err(SwapError::Transfer)
    );
    let close = token_instruction(
        9,
        vec![
            AccountMeta::new(wrapped, false),
            AccountMeta::new(OTHER, false),
            AccountMeta::new_readonly(USER, true),
        ],
    );
    assert_eq!(check(close), Err(SwapError::Transfer));
    assert_eq!(
        check(create_associated_token_account(
            &USER,
            &OTHER,
            &WRAPPED_SOL_MINT,
            &TOKEN
        )),
        Err(SwapError::Transfer)
    );
}

#[test]
fn rule_4_refuses_token_authority_changes() {
    // Transfer, Approve, SetAuthority, TransferChecked, ApproveChecked.
    for tag in [3, 4, 6, 12, 13] {
        assert_eq!(
            check(token_instruction(tag, vec![AccountMeta::new(USER, true)])),
            Err(SwapError::TokenAuthority)
        );
    }
}

#[test]
fn refuses_a_high_priority_fee() {
    assert_eq!(
        check(compute(3, &u64::MAX.to_le_bytes())),
        Err(SwapError::PriorityFee)
    );
}

fn wallet(before: u64, after: u64) -> AccountChange {
    let account = |lamports| {
        Some(RawAccount {
            owner: SYSTEM.to_string(),
            lamports,
            data: String::new(),
        })
    };
    AccountChange {
        address: USER.to_string(),
        before: account(before),
        after: account(after),
    }
}

fn token_account(mint: &str, owner: Address, amount: u64, delegated: bool) -> Option<RawAccount> {
    let mut data = vec![0u8; 165];
    data[0..32].copy_from_slice(Address::from_str(mint).unwrap().as_ref());
    data[32..64].copy_from_slice(owner.as_ref());
    data[64..72].copy_from_slice(&amount.to_le_bytes());
    data[72] = u8::from(delegated);
    Some(RawAccount {
        owner: TOKEN.to_string(),
        lamports: 2_039_280,
        data: STANDARD.encode(data),
    })
}

fn change(mint: &str, before: Option<u64>, after: u64) -> AccountChange {
    AccountChange {
        address: OTHER.to_string(),
        before: before.and_then(|amount| token_account(mint, USER, amount, false)),
        after: token_account(mint, USER, after, false),
    }
}

fn simulate(wallet: AccountChange, tokens: &[AccountChange]) -> Result<(), SwapError> {
    check_simulation(&USER, &quote(), &wallet, tokens)
}

const START: u64 = 5_000_000_000;
const PAID: u64 = START - 1_000_000_000 - 2_044_280;

#[test]
fn rule_5_accepts_the_quoted_balances() {
    let received = change(USDC, None, 100_000_000);
    assert_eq!(simulate(wallet(START, PAID), &[received]), Ok(()));
}

#[test]
fn rule_5_refuses_paying_too_much_or_receiving_too_little() {
    let received = change(USDC, None, 100_000_000);
    assert_eq!(
        simulate(wallet(START, PAID - 100_000_000), &[received.clone()]),
        Err(SwapError::Balances)
    );
    let short = change(USDC, None, 99_999_999);
    assert_eq!(
        simulate(wallet(START, PAID), &[short]),
        Err(SwapError::Balances)
    );
    let bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
    assert_eq!(
        simulate(wallet(START, PAID), &[received, change(bonk, Some(5), 0)]),
        Err(SwapError::Balances)
    );
}

#[test]
fn rule_5_refuses_draining_existing_wrapped_sol() {
    let mut drained = change(&WRAPPED_SOL_MINT.to_string(), Some(9), 0);
    drained.before.as_mut().unwrap().lamports = 3_000_000_000;
    let received = change(USDC, None, 100_000_000);
    assert_eq!(
        simulate(wallet(START, PAID), &[received, drained]),
        Err(SwapError::Balances)
    );
}

#[test]
fn rule_5_refuses_a_new_delegate_or_owner() {
    for after in [
        token_account(USDC, USER, 100_000_000, true),
        token_account(USDC, OTHER, 100_000_000, false),
    ] {
        let mut received = change(USDC, None, 0);
        received.after = after;
        assert_eq!(
            simulate(wallet(START, PAID), &[received]),
            Err(SwapError::TokenAuthority)
        );
    }
}
