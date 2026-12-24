//! The browser wallet's Rust side. [`session::Session`] holds the logic and is
//! tested natively; this file only exposes it to JavaScript.

pub mod session;

use wasm_bindgen::prelude::wasm_bindgen;

#[wasm_bindgen]
#[derive(Default)]
pub struct Wallet(session::Session);

#[wasm_bindgen]
impl Wallet {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Wallet {
        Wallet::default()
    }

    /// Runs one command. `now` is Unix seconds. The reply is JSON:
    /// `{"ok":true,"result":…}` or `{"ok":false,"error":{"code":…,"message":…}}`.
    pub fn handle(&mut self, command: &str, args: &str, now: f64) -> String {
        let reply = serde_json::from_str(args)
            .map_err(|_| session::CommandError::input("Unreadable arguments"))
            .and_then(|args| self.0.handle(command, args, now as u64));
        match reply {
            Ok(result) => serde_json::json!({ "ok": true, "result": result }),
            Err(error) => serde_json::json!({ "ok": false, "error": error }),
        }
        .to_string()
    }
}
