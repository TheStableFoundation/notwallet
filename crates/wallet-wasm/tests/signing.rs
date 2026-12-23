use {
    base64::{engine::general_purpose::STANDARD, Engine},
    serde_json::{json, Value},
    smbcloud_wallet_tx::message::parse_transaction,
    smbcloud_wallet_wasm::session::{Session, PENDING_TTL_SECONDS},
};

const PASSWORD: &str = "correct horse battery";
const PHRASE: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const ADDRESS: &str = "HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk";
const RECIPIENT: &str = "GHwjki2QkzkY9ZsDWEpvxk8EAckm8FuAtsohQYW9RFnj";

fn imported() -> (Session, Value) {
    let mut session = Session::default();
    let reply = session
        .handle(
            "import",
            json!({ "phrase": PHRASE, "password": PASSWORD, "has_vault": false }),
            1,
        )
        .unwrap();
    (session, reply["envelope"].clone())
}

fn prepare(session: &mut Session) -> Value {
    session
        .handle(
            "prepare_transfer",
            json!({
                "to": RECIPIENT,
                "amount": "1000000",
                "token": null,
                "recipient_owner": null,
                "blockhash": "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi",
                "token_account_rent": "2039280",
            }),
            100,
        )
        .unwrap()
}

fn confirm(session: &mut Session, id: &Value, now: u64) -> Result<Value, &'static str> {
    session
        .handle("confirm", json!({ "id": id }), now)
        .map_err(|e| e.code)
}

#[test]
fn signs_the_prepared_message_once() {
    let (mut session, _) = imported();
    let prepared = prepare(&mut session);
    let signed = confirm(&mut session, &prepared["pending_id"], 101).unwrap();
    let message = parse_transaction(signed["transaction"].as_str().unwrap()).unwrap();
    assert_eq!(
        STANDARD.encode(message.serialize()),
        prepared["message"].as_str().unwrap()
    );
    assert_eq!(
        confirm(&mut session, &prepared["pending_id"], 101),
        Err("expired")
    );
}

#[test]
fn a_prepared_transaction_expires() {
    let (mut session, _) = imported();
    let prepared = prepare(&mut session);
    let late = 100 + PENDING_TTL_SECONDS + 1;
    assert_eq!(
        confirm(&mut session, &prepared["pending_id"], late),
        Err("expired")
    );
}

#[test]
fn locking_drops_the_keys_and_anything_pending() {
    let (mut session, envelope) = imported();
    let prepared = prepare(&mut session);
    session.handle("lock", json!({}), 101).unwrap();
    assert_eq!(
        confirm(&mut session, &prepared["pending_id"], 101),
        Err("locked")
    );
    session
        .handle(
            "unlock",
            json!({ "password": PASSWORD, "envelope": envelope }),
            102,
        )
        .unwrap();
    assert_eq!(
        confirm(&mut session, &prepared["pending_id"], 103),
        Err("expired")
    );
}

#[test]
fn no_reply_carries_a_key_or_an_imported_phrase() {
    let (mut session, envelope) = imported();
    let state = session.handle("state", json!({}), 1).unwrap();
    assert_eq!(state["accounts"][0]["pubkey"], ADDRESS);
    let replies = format!("{state}{envelope}{}", prepare(&mut session));
    assert!(!replies.contains("abandon"));
    assert!(!replies.contains("privkey"));
}

#[test]
fn reveal_needs_the_password() {
    let (mut session, envelope) = imported();
    let state = session.handle("state", json!({}), 1).unwrap();
    let seed_id = &state["accounts"][0]["seed_id"];
    let mut reveal = |password: &str| {
        session.handle(
            "reveal",
            json!({ "password": password, "envelope": envelope, "seed_id": seed_id }),
            1,
        )
    };
    assert_eq!(reveal("wrong password").unwrap_err().code, "unlock_failed");
    assert_eq!(reveal(PASSWORD).unwrap()["phrase"], PHRASE);
}

#[test]
fn a_stored_vault_is_not_replaced() {
    let mut session = Session::default();
    let error = session
        .handle(
            "create",
            json!({ "password": PASSWORD, "has_vault": true }),
            1,
        )
        .unwrap_err();
    assert_eq!(error.code, "locked");
}

#[test]
fn refuses_the_same_phrase_twice() {
    let (mut session, _) = imported();
    let error = session
        .handle("import", json!({ "phrase": PHRASE, "has_vault": true }), 2)
        .unwrap_err();
    assert_eq!(error.code, "duplicate_seed");
}
