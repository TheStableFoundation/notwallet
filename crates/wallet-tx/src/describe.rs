//! Spells out a transaction a website asks to have signed. Anything that can't
//! be put into words is refused: there is no blind signing.

use {
    crate::{
        programs::{
            associated_token_address, is_token_program, ASSOCIATED_TOKEN, COMPUTE_BUDGET, SYSTEM,
        },
        swap::MAX_PRIORITY_FEE_LAMPORTS,
    },
    serde::Serialize,
    solana_address::Address,
    solana_message::VersionedMessage,
};

const DEFAULT_COMPUTE_LIMIT: u64 = 1_400_000;

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum DescribeError {
    #[error("This site asks for someone else to pay or sign")]
    Signers,
    #[error("NotWallet can't explain what this transaction does, so it won't sign it")]
    Unknown,
    #[error("This transaction's priority fee is too high")]
    PriorityFee,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Action {
    Sol {
        to: String,
        #[serde(with = "crate::amount")]
        amount: u64,
    },
    Token {
        mint: String,
        /// The receiving token account, not the wallet that owns it.
        to_account: String,
        #[serde(with = "crate::amount")]
        amount: u64,
        decimals: u8,
    },
    OpenAccount {
        owner: String,
        mint: String,
    },
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Description {
    pub actions: Vec<Action>,
    #[serde(with = "crate::amount")]
    pub priority_fee: u64,
}

pub fn describe(message: &VersionedMessage, user: &Address) -> Result<Description, DescribeError> {
    let keys = message.static_account_keys();
    if message.header().num_required_signatures != 1 || keys.first() != Some(user) {
        return Err(DescribeError::Signers);
    }
    // Lookup tables would hide which accounts are used.
    if message
        .address_table_lookups()
        .is_some_and(|lookups| !lookups.is_empty())
    {
        return Err(DescribeError::Unknown);
    }

    let mut actions = Vec::new();
    let mut compute_limit = DEFAULT_COMPUTE_LIMIT;
    let mut compute_price = 0u64;
    for instruction in message.instructions() {
        let key = |index: u8| {
            keys.get(usize::from(index))
                .copied()
                .ok_or(DescribeError::Unknown)
        };
        let program = key(instruction.program_id_index)?;
        let accounts = instruction
            .accounts
            .iter()
            .map(|&index| key(index))
            .collect::<Result<Vec<_>, _>>()?;
        let data = instruction.data.as_slice();

        match (program, data, accounts.as_slice()) {
            (SYSTEM, [2, 0, 0, 0, amount @ ..], [from, to]) if from == user => {
                actions.push(Action::Sol {
                    to: to.to_string(),
                    amount: number(amount)?,
                });
            }
            (program, [12, rest @ ..], [_, mint, to, authority])
                if is_token_program(&program) && authority == user && rest.len() == 9 =>
            {
                actions.push(Action::Token {
                    mint: mint.to_string(),
                    to_account: to.to_string(),
                    amount: number(&rest[..8])?,
                    decimals: rest[8],
                });
            }
            (ASSOCIATED_TOKEN, [] | [0] | [1], [payer, account, owner, mint, system, token])
                if payer == user
                    && *system == SYSTEM
                    && is_token_program(token)
                    && *account == associated_token_address(owner, mint, token) =>
            {
                actions.push(Action::OpenAccount {
                    owner: owner.to_string(),
                    mint: mint.to_string(),
                });
            }
            (COMPUTE_BUDGET, [2, limit @ ..], []) => {
                let bytes = limit.try_into().map_err(|_| DescribeError::Unknown)?;
                compute_limit = u64::from(u32::from_le_bytes(bytes));
            }
            (COMPUTE_BUDGET, [3, price @ ..], []) => compute_price = number(price)?,
            _ => return Err(DescribeError::Unknown),
        }
    }
    if actions.is_empty() {
        return Err(DescribeError::Unknown);
    }

    let priority_fee = u128::from(compute_price) * u128::from(compute_limit) / 1_000_000;
    if priority_fee > u128::from(MAX_PRIORITY_FEE_LAMPORTS) {
        return Err(DescribeError::PriorityFee);
    }
    Ok(Description {
        actions,
        priority_fee: priority_fee as u64,
    })
}

fn number(bytes: &[u8]) -> Result<u64, DescribeError> {
    Ok(u64::from_le_bytes(
        bytes.try_into().map_err(|_| DescribeError::Unknown)?,
    ))
}
