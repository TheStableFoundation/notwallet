//! An unlocked wallet and its commands. Private keys are derived inside a
//! command and dropped with it; no reply carries one.

use {
    base64::{engine::general_purpose::STANDARD, Engine},
    bip39::Mnemonic,
    serde::{de::DeserializeOwned, Deserialize, Serialize},
    serde_json::{json, Value},
    smbcloud_wallet_keys::{
        create_seed_phrase::create_seed_phrase,
        derive_keypair::derive_keypair_default,
        vault::{new_id, Account, Contents, Envelope, Origin, Seed, VaultError, VaultKey},
    },
    smbcloud_wallet_tx::{
        describe::describe,
        message::{parse_transaction, sign, sign_off_chain},
        programs::associated_token_address,
        swap::{check_message, check_simulation, AccountChange, Quote},
        transfer::{self, TREASURY},
        Address,
    },
    solana_keypair::Keypair,
    solana_signer::Signer,
    std::{collections::HashMap, str::FromStr},
};

pub const PENDING_TTL_SECONDS: u64 = 60;
const MAX_NAME_LENGTH: usize = 40;

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct CommandError {
    pub code: &'static str,
    pub message: String,
}

impl CommandError {
    fn new(code: &'static str, message: impl ToString) -> Self {
        Self {
            code,
            message: message.to_string(),
        }
    }

    pub fn input(message: impl ToString) -> Self {
        Self::new("invalid_input", message)
    }

    fn locked() -> Self {
        Self::new("locked", "Unlock your wallet first")
    }
}

impl From<VaultError> for CommandError {
    fn from(error: VaultError) -> Self {
        let code = match error {
            VaultError::WeakPassword => "weak_password",
            VaultError::Unlock => "unlock_failed",
            VaultError::Unsupported => "unsupported_vault",
            VaultError::Internal => "internal",
        };
        Self::new(code, error)
    }
}

type Reply = Result<Value, CommandError>;

struct Unlocked {
    key: VaultKey,
    contents: Contents,
}

struct Pending {
    transaction: String,
    account_id: String,
    expires: u64,
}

#[derive(Default)]
pub struct Session {
    unlocked: Option<Unlocked>,
    pending: HashMap<String, Pending>,
}

fn parse<T: DeserializeOwned>(args: Value) -> Result<T, CommandError> {
    serde_json::from_value(args).map_err(|_| CommandError::input("Missing or invalid arguments"))
}

fn address(value: &str) -> Result<Address, CommandError> {
    Address::from_str(value).map_err(|_| CommandError::input("Enter a valid Solana address"))
}

#[derive(Deserialize)]
struct NewSeed {
    #[serde(default)]
    password: String,
    #[serde(default)]
    phrase: String,
    /// Whether a vault is already stored.
    has_vault: bool,
}

#[derive(Deserialize)]
struct Unlock {
    #[serde(default)]
    password: String,
    #[serde(default)]
    key: String,
    envelope: Envelope,
}

#[derive(Deserialize)]
struct Id {
    id: String,
    #[serde(default)]
    name: String,
}

#[derive(Deserialize)]
struct Reveal {
    password: String,
    envelope: Envelope,
    seed_id: String,
}

#[derive(Deserialize)]
struct TransferAccounts {
    from: String,
    to: String,
    mint: Option<String>,
    program: Option<String>,
}

#[derive(Deserialize)]
struct PrepareSite {
    transaction: String,
    /// The address the site was given.
    account: String,
}

#[derive(Deserialize)]
struct PrepareSwap {
    transaction: String,
    quote: Quote,
    tables: HashMap<String, Vec<String>>,
    wallet: AccountChange,
    tokens: Vec<AccountChange>,
}

impl Session {
    pub fn handle(&mut self, command: &str, args: Value, now: u64) -> Reply {
        match command {
            "create" => self.add_seed(parse(args)?, Origin::Created, now),
            "import" => self.add_seed(parse(args)?, Origin::Imported, now),
            "unlock" => self.unlock(parse(args)?),
            "lock" => {
                self.unlocked = None;
                self.pending.clear();
                Ok(json!({}))
            }
            "export_key" => Ok(json!({ "key": self.unlocked()?.key.export().as_str() })),
            "state" => self.state(),
            "derive_next" => self.derive_next(parse(args)?),
            "set_active" => self.set_active(parse(args)?),
            "rename" => self.rename(parse(args)?),
            "reveal" => self.reveal(parse(args)?),
            "transfer_accounts" => self.transfer_accounts(parse(args)?),
            "prepare_transfer" => self.prepare_transfer(args, now),
            "swap_tables" => swap_tables(args),
            "prepare_swap" => self.prepare_swap(parse(args)?, now),
            "confirm" => self.confirm(parse(args)?, now),
            "build_transfer" => build_transfer(args),
            "prepare_site" => self.prepare_site(parse(args)?, now),
            "sign_message" => self.sign_message(args),
            _ => Err(CommandError::new("unknown_command", "Unknown command")),
        }
    }

    fn unlocked(&self) -> Result<&Unlocked, CommandError> {
        self.unlocked.as_ref().ok_or_else(CommandError::locked)
    }

    /// Applies a change and returns the new envelope for the caller to store.
    fn change(
        &mut self,
        change: impl FnOnce(&mut Contents) -> Result<(), CommandError>,
    ) -> Result<Envelope, CommandError> {
        let unlocked = self.unlocked.as_mut().ok_or_else(CommandError::locked)?;
        let mut contents = unlocked.contents.clone();
        change(&mut contents)?;
        let envelope = unlocked.key.seal(&contents)?;
        unlocked.contents = contents;
        Ok(envelope)
    }

    fn add_seed(&mut self, args: NewSeed, origin: Origin, now: u64) -> Reply {
        let phrase = match origin {
            Origin::Created => create_seed_phrase(None, None)
                .map_err(|e| CommandError::new("internal", e))?
                .to_string(),
            Origin::Imported => {
                let words = args.phrase.split_whitespace().collect::<Vec<_>>();
                let phrase = words.join(" ").to_lowercase();
                Mnemonic::from_str(&phrase).map_err(|_| {
                    CommandError::input("That recovery phrase is not valid. Check each word")
                })?;
                phrase
            }
        };

        // A stored vault is only ever added to, never replaced.
        if self.unlocked.is_none() {
            if args.has_vault {
                return Err(CommandError::locked());
            }
            self.unlocked = Some(Unlocked {
                key: VaultKey::create(&args.password)?,
                contents: Contents::default(),
            });
        }

        let seed_id = new_id()?;
        let account_id = new_id()?;
        let envelope = self.change(|contents| {
            if contents.seeds.iter().any(|seed| seed.phrase == phrase) {
                return Err(CommandError::new(
                    "duplicate_seed",
                    "That recovery phrase is already in this wallet",
                ));
            }
            let name = format!("Account {}", contents.accounts.len() + 1);
            contents.seeds.push(Seed {
                id: seed_id.clone(),
                phrase: phrase.clone(),
                origin,
                created_at: now,
            });
            contents.accounts.push(Account {
                id: account_id.clone(),
                seed_id: seed_id.clone(),
                index: 0,
                name,
            });
            contents.active = Some(account_id.clone());
            Ok(())
        })?;
        self.pending.clear();

        let mut reply = json!({ "envelope": envelope, "seed_id": seed_id });
        if origin == Origin::Created {
            reply["phrase"] = json!(phrase);
        }
        Ok(reply)
    }

    fn unlock(&mut self, args: Unlock) -> Reply {
        let key = if args.key.is_empty() {
            VaultKey::for_envelope(&args.password, &args.envelope)?
        } else {
            VaultKey::import(&args.key, &args.envelope)?
        };
        let contents = key.open(&args.envelope)?;
        self.pending.clear();
        self.unlocked = Some(Unlocked { key, contents });
        Ok(json!({}))
    }

    fn keypair(&self, account: &Account) -> Result<Keypair, CommandError> {
        let seed = self
            .unlocked()?
            .contents
            .seeds
            .iter()
            .find(|seed| seed.id == account.seed_id)
            .ok_or_else(|| CommandError::new("internal", "Account without a recovery phrase"))?;
        derive_keypair_default(&seed.phrase, account.index)
            .map_err(|e| CommandError::new("internal", e))
    }

    fn active(&self) -> Result<(&Account, Keypair), CommandError> {
        let contents = &self.unlocked()?.contents;
        let account = contents
            .accounts
            .iter()
            .find(|account| Some(&account.id) == contents.active.as_ref())
            .ok_or_else(|| CommandError::new("internal", "No active account"))?;
        Ok((account, self.keypair(account)?))
    }

    fn state(&self) -> Reply {
        let Some(unlocked) = &self.unlocked else {
            return Ok(json!({ "unlocked": false }));
        };
        let accounts = unlocked
            .contents
            .accounts
            .iter()
            .map(|account| {
                Ok(json!({
                    "id": account.id,
                    "seed_id": account.seed_id,
                    "index": account.index,
                    "name": account.name,
                    "pubkey": self.keypair(account)?.pubkey().to_string(),
                }))
            })
            .collect::<Result<Vec<_>, CommandError>>()?;
        Ok(json!({
            "unlocked": true,
            "accounts": accounts,
            "active": unlocked.contents.active,
        }))
    }

    fn derive_next(&mut self, args: Id) -> Reply {
        let account_id = new_id()?;
        let envelope = self.change(|contents| {
            if !contents.seeds.iter().any(|seed| seed.id == args.id) {
                return Err(CommandError::input("Unknown recovery phrase"));
            }
            let index = contents
                .accounts
                .iter()
                .filter(|account| account.seed_id == args.id)
                .map(|account| account.index + 1)
                .max()
                .unwrap_or(0);
            contents.accounts.push(Account {
                id: account_id.clone(),
                seed_id: args.id.clone(),
                index,
                name: format!("Account {}", contents.accounts.len() + 1),
            });
            contents.active = Some(account_id.clone());
            Ok(())
        })?;
        self.pending.clear();
        Ok(json!({ "envelope": envelope }))
    }

    fn set_active(&mut self, args: Id) -> Reply {
        let envelope = self.change(|contents| {
            if !contents.accounts.iter().any(|a| a.id == args.id) {
                return Err(CommandError::input("Unknown account"));
            }
            contents.active = Some(args.id.clone());
            Ok(())
        })?;
        self.pending.clear();
        Ok(json!({ "envelope": envelope }))
    }

    fn rename(&mut self, args: Id) -> Reply {
        let name = args.name.trim().to_string();
        if name.is_empty() || name.chars().count() > MAX_NAME_LENGTH {
            return Err(CommandError::input("Use a name of 1 to 40 characters"));
        }
        let envelope = self.change(|contents| {
            let account = contents
                .accounts
                .iter_mut()
                .find(|a| a.id == args.id)
                .ok_or_else(|| CommandError::input("Unknown account"))?;
            account.name = name;
            Ok(())
        })?;
        Ok(json!({ "envelope": envelope }))
    }

    /// The only reply that carries a recovery phrase. The password is checked
    /// against the stored vault even though the session is unlocked.
    fn reveal(&mut self, args: Reveal) -> Reply {
        self.unlocked()?;
        let contents =
            VaultKey::for_envelope(&args.password, &args.envelope)?.open(&args.envelope)?;
        let seed = contents
            .seeds
            .iter()
            .find(|seed| seed.id == args.seed_id)
            .ok_or_else(|| CommandError::input("Unknown recovery phrase"))?;
        Ok(json!({ "phrase": seed.phrase }))
    }

    /// The addresses the caller has to look up before preparing a transfer.
    fn transfer_accounts(&mut self, args: TransferAccounts) -> Reply {
        let from = address(&args.from)?;
        let to = address(&args.to)?;
        let mut reply = json!({ "from": from.to_string(), "to": to.to_string() });
        if let (Some(mint), Some(program)) = (&args.mint, &args.program) {
            let (mint, program) = (address(mint)?, address(program)?);
            for (name, owner) in [("source", from), ("recipient", to), ("treasury", TREASURY)] {
                reply[name] = json!(associated_token_address(&owner, &mint, &program).to_string());
            }
        }
        Ok(reply)
    }

    fn hold(&mut self, transaction: String, now: u64) -> Result<String, CommandError> {
        let account_id = self.active()?.0.id.clone();
        let pending_id = new_id()?;
        // One thing to confirm at a time.
        self.pending.clear();
        self.pending.insert(
            pending_id.clone(),
            Pending {
                transaction,
                account_id,
                expires: now + PENDING_TTL_SECONDS,
            },
        );
        Ok(pending_id)
    }

    fn prepare_transfer(&mut self, mut args: Value, now: u64) -> Reply {
        let from = self.active()?.1.pubkey().to_string();
        args.as_object_mut()
            .ok_or_else(|| CommandError::input("Missing or invalid arguments"))?
            .insert("from".into(), json!(from));
        let mut reply = build_transfer(args)?;
        let wire = reply["transaction"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        reply["pending_id"] = json!(self.hold(wire, now)?);
        Ok(reply)
    }

    fn prepare_site(&mut self, args: PrepareSite, now: u64) -> Reply {
        let user = self.active()?.1.pubkey();
        if args.account != user.to_string() {
            return Err(CommandError::new(
                "wrong_account",
                "Switch to the account this site is connected to",
            ));
        }
        let rejected = |e: &dyn std::fmt::Display| CommandError::new("rejected", e);
        let message = parse_transaction(&args.transaction).map_err(|e| rejected(&e))?;
        let description = describe(&message, &user).map_err(|e| rejected(&e))?;
        let blockhash = message.recent_blockhash().to_string();
        let message = STANDARD.encode(message.serialize());
        let pending_id = self.hold(args.transaction, now)?;
        Ok(json!({
            "pending_id": pending_id,
            "blockhash": blockhash,
            "message": message,
            "description": description,
        }))
    }

    fn prepare_swap(&mut self, args: PrepareSwap, now: u64) -> Reply {
        let user = self.active()?.1.pubkey();
        let rejected = |e: &dyn std::fmt::Display| CommandError::new("rejected", e);
        let message = parse_transaction(&args.transaction).map_err(|e| rejected(&e))?;
        check_message(&message, &user, &args.quote, &args.tables).map_err(|e| rejected(&e))?;
        if args.wallet.address != user.to_string() {
            return Err(CommandError::input("Simulation is for another account"));
        }
        check_simulation(&user, &args.quote, &args.wallet, &args.tokens)
            .map_err(|e| rejected(&e))?;
        let pending_id = self.hold(args.transaction, now)?;
        Ok(json!({ "pending_id": pending_id }))
    }

    fn confirm(&mut self, args: Id, now: u64) -> Reply {
        let keypair = self.active()?.1;
        let account_id = self.active()?.0.id.clone();
        // Removed before signing, so an id works once.
        let pending = self
            .pending
            .remove(&args.id)
            .filter(|p| p.expires >= now && p.account_id == account_id)
            .ok_or_else(|| CommandError::new("expired", "That request expired. Start again"))?;
        let message = parse_transaction(&pending.transaction)
            .map_err(|e| CommandError::new("internal", e))?;
        let transaction = sign(message, &keypair).map_err(|e| CommandError::new("rejected", e))?;
        Ok(json!({ "transaction": transaction }))
    }

    fn sign_message(&mut self, args: Value) -> Reply {
        #[derive(Deserialize)]
        struct Args {
            message: String,
        }
        let args: Args = parse(args)?;
        let bytes = STANDARD
            .decode(args.message)
            .map_err(|_| CommandError::input("Unreadable message"))?;
        let signature = sign_off_chain(&bytes, &self.active()?.1)
            .map_err(|e| CommandError::new("rejected", e))?;
        Ok(json!({ "signature": signature }))
    }
}

/// An unsigned transfer and what it does. Needs no keys, so it also serves a
/// page whose signer is the extension.
fn build_transfer(args: Value) -> Reply {
    let transfer = transfer::build(&parse(args)?).map_err(CommandError::input)?;
    let message = transfer.message.serialize();
    // Wire format with one empty signature.
    let mut wire = vec![1u8];
    wire.extend_from_slice(&[0; 64]);
    wire.extend_from_slice(&message);
    Ok(json!({
        "summary": transfer.summary,
        "message": STANDARD.encode(message),
        "transaction": STANDARD.encode(wire),
    }))
}

/// The address lookup tables a transaction names, for the caller to fetch.
fn swap_tables(args: Value) -> Reply {
    #[derive(Deserialize)]
    struct Args {
        transaction: String,
    }
    let args: Args = parse(args)?;
    let message =
        parse_transaction(&args.transaction).map_err(|e| CommandError::new("rejected", e))?;
    let tables: Vec<String> = message
        .address_table_lookups()
        .unwrap_or_default()
        .iter()
        .map(|lookup| lookup.account_key.to_string())
        .collect();
    Ok(json!({ "tables": tables }))
}
