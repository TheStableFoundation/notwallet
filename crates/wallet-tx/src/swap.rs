//! Checks on Jupiter swap transactions, which are untrusted input.

use {
    crate::programs::{
        associated_token_address, is_token_program, ASSOCIATED_TOKEN, COMPUTE_BUDGET, JUPITER_V6,
        SYSTEM, TOKEN, TOKEN_2022, WRAPPED_SOL_MINT,
    },
    base64::{engine::general_purpose::STANDARD, Engine},
    serde::Deserialize,
    solana_address::Address,
    solana_message::VersionedMessage,
    std::{collections::HashMap, str::FromStr},
};

/// The most a swap may pay in priority fee, in lamports.
pub const MAX_PRIORITY_FEE_LAMPORTS: u64 = 10_000_000;
/// SOL a swap may spend beyond its input: network fees and account rent.
pub const MAX_SOL_OVERHEAD_LAMPORTS: u64 = 20_000_000;
const DEFAULT_COMPUTE_LIMIT: u64 = 1_400_000;

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum SwapError {
    #[error("The swap could not be read")]
    Unreadable,
    #[error("The swap expects someone else to pay or sign")]
    Signers,
    #[error("The swap calls an unexpected program")]
    Program,
    #[error("The swap moves funds somewhere unexpected")]
    Transfer,
    #[error("The swap asks for control over your tokens")]
    TokenAuthority,
    #[error("The swap's priority fee is too high")]
    PriorityFee,
    #[error("The swap would take more than quoted or return less")]
    Balances,
}

/// The quote the user saw.
#[derive(Debug, Clone, Deserialize)]
pub struct Quote {
    pub input_mint: String,
    pub output_mint: String,
    #[serde(with = "crate::amount")]
    pub in_amount: u64,
    #[serde(with = "crate::amount")]
    pub min_out: u64,
}

struct Resolved<'a> {
    program: Address,
    accounts: Vec<Address>,
    data: &'a [u8],
}

/// Rules 1 to 4 of the spec. `tables` holds the contents of every address
/// lookup table the message names.
pub fn check_message(
    message: &VersionedMessage,
    user: &Address,
    quote: &Quote,
    tables: &HashMap<String, Vec<String>>,
) -> Result<(), SwapError> {
    let keys = message.static_account_keys();
    if message.header().num_required_signatures != 1 || keys.first() != Some(user) {
        return Err(SwapError::Signers);
    }
    let input = Address::from_str(&quote.input_mint).map_err(|_| SwapError::Unreadable)?;

    let mut all = keys.to_vec();
    if let Some(lookups) = message.address_table_lookups() {
        // Accounts are ordered: every table's writable entries, then readonly.
        let load = |table: &Address, indexes: &[u8], all: &mut Vec<Address>| {
            let entries = tables
                .get(&table.to_string())
                .ok_or(SwapError::Unreadable)?;
            for &index in indexes {
                let entry = entries
                    .get(usize::from(index))
                    .ok_or(SwapError::Unreadable)?;
                all.push(Address::from_str(entry).map_err(|_| SwapError::Unreadable)?);
            }
            Ok::<_, SwapError>(())
        };
        for lookup in lookups {
            load(&lookup.account_key, &lookup.writable_indexes, &mut all)?;
        }
        for lookup in lookups {
            load(&lookup.account_key, &lookup.readonly_indexes, &mut all)?;
        }
    }

    let mut compute_limit = DEFAULT_COMPUTE_LIMIT;
    let mut compute_price = 0u64;
    let mut wrapped = 0u64;
    for compiled in message.instructions() {
        let instruction = Resolved {
            // The runtime only allows programs from the static keys.
            program: *keys
                .get(usize::from(compiled.program_id_index))
                .ok_or(SwapError::Unreadable)?,
            accounts: compiled
                .accounts
                .iter()
                .map(|&i| {
                    all.get(usize::from(i))
                        .copied()
                        .ok_or(SwapError::Unreadable)
                })
                .collect::<Result<_, _>>()?,
            data: &compiled.data,
        };
        match instruction.program {
            JUPITER_V6 => {}
            COMPUTE_BUDGET => match instruction.data {
                [2, rest @ ..] => {
                    let bytes = rest.try_into().map_err(|_| SwapError::Unreadable)?;
                    compute_limit = u64::from(u32::from_le_bytes(bytes));
                }
                [3, rest @ ..] => {
                    let bytes = rest.try_into().map_err(|_| SwapError::Unreadable)?;
                    compute_price = u64::from_le_bytes(bytes);
                }
                [1 | 4, ..] => {}
                _ => return Err(SwapError::Program),
            },
            SYSTEM => {
                // Only wrapping SOL: a transfer into the user's own wSOL account.
                wrapped = wrapped.saturating_add(wrap_amount(&instruction, user, &input)?);
                if wrapped > quote.in_amount {
                    return Err(SwapError::Transfer);
                }
            }
            ASSOCIATED_TOKEN => {
                let creates = matches!(instruction.data, [] | [0] | [1]);
                if !creates
                    || instruction.accounts.first() != Some(user)
                    || instruction.accounts.get(2) != Some(user)
                {
                    return Err(SwapError::Transfer);
                }
            }
            TOKEN | TOKEN_2022 => match instruction.data {
                // SyncNative
                [17] => {}
                // CloseAccount: the rent and any SOL must come back to the user.
                [9] => {
                    if instruction.accounts.get(1) != Some(user)
                        || instruction.accounts.get(2) != Some(user)
                    {
                        return Err(SwapError::Transfer);
                    }
                }
                _ => return Err(SwapError::TokenAuthority),
            },
            _ => return Err(SwapError::Program),
        }
    }

    let priority_fee = u128::from(compute_price) * u128::from(compute_limit) / 1_000_000;
    if priority_fee > u128::from(MAX_PRIORITY_FEE_LAMPORTS) {
        return Err(SwapError::PriorityFee);
    }
    Ok(())
}

fn wrap_amount(instruction: &Resolved, user: &Address, input: &Address) -> Result<u64, SwapError> {
    let wrapped_account = associated_token_address(user, &WRAPPED_SOL_MINT, &TOKEN);
    match (instruction.data, instruction.accounts.as_slice()) {
        ([2, 0, 0, 0, amount @ ..], [from, to])
            if from == user && *to == wrapped_account && *input == WRAPPED_SOL_MINT =>
        {
            let bytes = amount.try_into().map_err(|_| SwapError::Unreadable)?;
            Ok(u64::from_le_bytes(bytes))
        }
        _ => Err(SwapError::Transfer),
    }
}

/// An account before and after a simulation, as the network returned it.
#[derive(Debug, Clone, Deserialize)]
pub struct AccountChange {
    pub address: String,
    pub before: Option<RawAccount>,
    pub after: Option<RawAccount>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RawAccount {
    pub owner: String,
    #[serde(with = "crate::amount")]
    pub lamports: u64,
    /// Base64.
    pub data: String,
}

struct TokenState {
    mint: Address,
    owner: Address,
    amount: u64,
    delegated: bool,
    close_authority: bool,
}

fn token_state(account: &RawAccount) -> Option<TokenState> {
    let program = Address::from_str(&account.owner).ok()?;
    if !is_token_program(&program) {
        return None;
    }
    let data = STANDARD.decode(&account.data).ok()?;
    if data.len() < 165 {
        return None;
    }
    Some(TokenState {
        mint: Address::try_from(&data[0..32]).ok()?,
        owner: Address::try_from(&data[32..64]).ok()?,
        amount: u64::from_le_bytes(data[64..72].try_into().ok()?),
        delegated: data[72..76] != [0; 4],
        close_authority: data[129..133] != [0; 4],
    })
}

/// Rule 5. `wallet` is the user's own account and `tokens` every token account
/// the user owns, plus the destination account even if it does not exist yet.
pub fn check_simulation(
    user: &Address,
    quote: &Quote,
    wallet: &AccountChange,
    tokens: &[AccountChange],
) -> Result<(), SwapError> {
    let input = Address::from_str(&quote.input_mint).map_err(|_| SwapError::Unreadable)?;
    let output = Address::from_str(&quote.output_mint).map_err(|_| SwapError::Unreadable)?;
    let (Some(before), Some(after)) = (&wallet.before, &wallet.after) else {
        return Err(SwapError::Balances);
    };
    // The wallet must stay a plain system account.
    if Address::from_str(&after.owner).ok() != Some(SYSTEM) || !after.data.is_empty() {
        return Err(SwapError::TokenAuthority);
    }

    // SOL and wrapped SOL count as one balance, so wrapping, unwrapping and
    // closing the temporary account all net out.
    let mut sol_before = before.lamports;
    let mut sol_after = after.lamports;
    let mut spent = 0u64;
    let mut gained = 0u64;
    for change in tokens {
        let before = change.before.as_ref().and_then(token_state);
        let after = change.after.as_ref().and_then(token_state);
        if let Some(after) = &after {
            let was_delegated = before.as_ref().is_some_and(|b| b.delegated);
            let was_closable = before.as_ref().is_some_and(|b| b.close_authority);
            if after.owner != *user
                || (after.delegated && !was_delegated)
                || (after.close_authority && !was_closable)
            {
                return Err(SwapError::TokenAuthority);
            }
        }
        let Some(mint) = before.as_ref().or(after.as_ref()).map(|state| state.mint) else {
            continue;
        };
        if mint == WRAPPED_SOL_MINT {
            let lamports =
                |account: &Option<RawAccount>| account.as_ref().map_or(0, |a| a.lamports);
            sol_before = sol_before.saturating_add(lamports(&change.before));
            sol_after = sol_after.saturating_add(lamports(&change.after));
            continue;
        }
        let was = before.as_ref().map_or(0, |state| state.amount);
        let is = after.as_ref().map_or(0, |state| state.amount);
        if is < was {
            // Only the input token may leave.
            if mint != input {
                return Err(SwapError::Balances);
            }
            spent = spent.saturating_add(was - is);
        } else if mint == output {
            gained = gained.saturating_add(is - was);
        }
    }

    let sol_spent = sol_before.saturating_sub(sol_after);
    let sol_gained = sol_after.saturating_sub(sol_before);
    let sol_allowance = if input == WRAPPED_SOL_MINT {
        quote.in_amount.saturating_add(MAX_SOL_OVERHEAD_LAMPORTS)
    } else {
        MAX_SOL_OVERHEAD_LAMPORTS
    };
    let enough_back = if output == WRAPPED_SOL_MINT {
        sol_gained.saturating_add(MAX_SOL_OVERHEAD_LAMPORTS) >= quote.min_out
    } else {
        gained >= quote.min_out
    };
    if sol_spent > sol_allowance || spent > quote.in_amount || !enough_back {
        return Err(SwapError::Balances);
    }
    Ok(())
}
