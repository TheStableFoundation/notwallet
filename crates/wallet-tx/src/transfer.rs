//! SOL and token transfers, including NotWallet's fee.

use {
    crate::programs::{
        self, associated_token_address, create_associated_token_account, is_token_program,
    },
    serde::{Deserialize, Serialize},
    solana_address::{address, Address},
    solana_hash::Hash,
    solana_message::{legacy::Message, VersionedMessage},
    solana_system_interface::instruction,
    std::str::FromStr,
};

/// 0.25%, rounded down and taken out of the amount sent.
pub const FEE_BPS: u64 = 25;
/// Must match `THE_STABLE_FOUNDATION_TREASURY_WALLET_FEE` in wallet-constants,
/// which can't be a dependency here because it reads `.env` at compile time.
pub const TREASURY: Address = address!("GHwjki2QkzkY9ZsDWEpvxk8EAckm8FuAtsohQYW9RFnj");

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum TransferError {
    #[error("Enter a valid Solana address")]
    InvalidAddress,
    #[error("Enter an amount above zero")]
    ZeroAmount,
    #[error("That address is a token account, not a wallet. Ask for the wallet address")]
    RecipientIsTokenAccount,
    #[error("That token can't be sent")]
    UnsupportedToken,
    #[error("Could not read the network's block hash")]
    InvalidBlockhash,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Token {
    pub mint: String,
    pub decimals: u8,
    /// The program that owns the mint.
    pub program: String,
    /// Whether the recipient and the treasury already have token accounts.
    pub recipient_has_account: bool,
    pub treasury_has_account: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Request {
    pub from: String,
    pub to: String,
    #[serde(with = "crate::amount")]
    pub amount: u64,
    /// `None` sends SOL.
    pub token: Option<Token>,
    /// Owner program of the recipient's account, if that account exists.
    pub recipient_owner: Option<String>,
    pub blockhash: String,
    /// Rent for one token account, from the network.
    #[serde(with = "crate::amount")]
    pub token_account_rent: u64,
}

/// What the user confirms.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Summary {
    pub recipient: String,
    pub mint: Option<String>,
    #[serde(with = "crate::amount")]
    pub amount: u64,
    #[serde(with = "crate::amount")]
    pub received: u64,
    #[serde(with = "crate::amount")]
    pub fee: u64,
    /// SOL the sender pays to open missing token accounts, in lamports.
    #[serde(with = "crate::amount")]
    pub account_rent: u64,
}

pub struct Transfer {
    pub message: VersionedMessage,
    pub summary: Summary,
}

pub fn fee_split(amount: u64) -> (u64, u64) {
    let fee = (u128::from(amount) * u128::from(FEE_BPS) / 10_000) as u64;
    (amount - fee, fee)
}

fn parse(address: &str) -> Result<Address, TransferError> {
    Address::from_str(address).map_err(|_| TransferError::InvalidAddress)
}

pub fn build(request: &Request) -> Result<Transfer, TransferError> {
    let from = parse(&request.from)?;
    let to = parse(&request.to)?;
    let blockhash =
        Hash::from_str(&request.blockhash).map_err(|_| TransferError::InvalidBlockhash)?;
    if request.amount == 0 {
        return Err(TransferError::ZeroAmount);
    }
    if let Some(owner) = &request.recipient_owner {
        if is_token_program(&parse(owner)?) {
            return Err(TransferError::RecipientIsTokenAccount);
        }
    }
    let (received, fee) = fee_split(request.amount);
    let mut account_rent = 0;
    let mut instructions = Vec::new();

    match &request.token {
        None => {
            if fee > 0 {
                instructions.push(instruction::transfer(&from, &TREASURY, fee));
            }
            instructions.push(instruction::transfer(&from, &to, received));
        }
        Some(token) => {
            let mint = parse(&token.mint)?;
            let program = parse(&token.program)?;
            if !is_token_program(&program) {
                return Err(TransferError::UnsupportedToken);
            }
            // Token transfers go to the wallet's token account, so a recipient
            // that is itself derived from a program would likely be a mistake.
            if !to.is_on_curve() {
                return Err(TransferError::InvalidAddress);
            }
            let source = associated_token_address(&from, &mint, &program);
            let mut pay = |owner: &Address, exists: bool, amount: u64| {
                if !exists {
                    account_rent += request.token_account_rent;
                    instructions.push(create_associated_token_account(
                        &from, owner, &mint, &program,
                    ));
                }
                instructions.push(programs::transfer_checked(
                    &program,
                    &source,
                    &mint,
                    &associated_token_address(owner, &mint, &program),
                    &from,
                    amount,
                    token.decimals,
                ));
            };
            if fee > 0 {
                pay(&TREASURY, token.treasury_has_account, fee);
            }
            pay(&to, token.recipient_has_account, received);
        }
    }

    let message = Message::new_with_blockhash(&instructions, Some(&from), &blockhash);
    Ok(Transfer {
        message: VersionedMessage::Legacy(message),
        summary: Summary {
            recipient: request.to.clone(),
            mint: request.token.as_ref().map(|token| token.mint.clone()),
            amount: request.amount,
            received,
            fee,
            account_rent,
        },
    })
}
