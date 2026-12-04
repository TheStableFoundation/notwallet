//! Chat feature module: NotWallet's AI assistant, Amethyst, running on Ed.
//!
//! Each Tauri command lives in its own file (`command_*.rs`). Shared types and
//! the model configuration are kept here.
//!
//! [`ed_agent`] owns the model lifecycle, inference and history, and
//! [`ed_agent_tauri`] carries its events to the webview. The model runs on the
//! device, and conversations are kept in memory only.

// ── Command submodules (one Tauri command per file) ──────────────────────────

pub mod command_cancel;
pub mod command_clear_history;
pub mod command_get_history;
pub mod command_get_status;
pub mod command_load_model;
pub mod command_send_message;
pub mod command_unload_model;

pub(crate) mod gate;
mod store;

// ── Re-exports so lib.rs can pull in commands with a flat path ───────────────

pub use command_cancel::chat_cancel;
pub use command_clear_history::chat_clear_history;
pub use command_get_history::chat_get_history;
pub use command_get_status::chat_get_status;
pub use command_load_model::chat_load_model;
pub use command_send_message::chat_send_message;
pub use command_unload_model::chat_unload_model;

// ── Imports ──────────────────────────────────────────────────────────────────

use {
    ed_agent::{Ed, GgufModelConfig, InferenceError, SamplingConfig},
    ed_agent_tauri::{EdSessions, TauriSink},
    gate::TurnGate,
    serde::{Deserialize, Serialize},
    std::sync::Arc,
    store::NoStore,
    tauri::{App, Manager},
    tsync::tsync,
};

/// The one conversation.
pub(crate) const SESSION: &str = "amethyst";

// ── Response / payload types ─────────────────────────────────────────────────

/// Payload of `chat_status_changed`, mirrored like [`ChatReplyPayload`].
#[derive(Debug, Clone, Serialize, Deserialize)]
#[tsync]
#[allow(dead_code)]
pub struct ChatStatusPayload {
    pub status: crate::constants::chat_status::ChatStatus,
    pub model_name: Option<String>,
    pub error: Option<String>,
}

/// A single message in the conversation, returned to the frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[tsync]
pub struct ChatMessagePayload {
    pub role: String,
    pub content: String,
}

/// Payload of `chat_reply`, the end of a turn.
///
/// `ed_agent_tauri` emits it; this mirrors its shape so `tsync` can describe it
/// to the frontend. Exactly one of `reply` and `error` is set.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[tsync]
#[allow(dead_code)]
pub struct ChatReplyPayload {
    /// The id the frontend gave `chat_send_message`.
    pub id: String,
    pub session: String,
    pub reply: Option<String>,
    /// Human-readable inference duration, or `None` on error.
    pub duration: Option<String>,
    pub error: Option<String>,
}

/// Payload of `chat_text_delta`, mirrored like [`ChatReplyPayload`].
#[derive(Debug, Clone, Serialize, Deserialize)]
#[tsync]
#[allow(dead_code)]
pub struct ChatTextDeltaPayload {
    pub session: String,
    pub id: String,
    pub delta: String,
}

/// Response returned by `chat_get_status`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[tsync]
pub struct ChatStatusResponse {
    pub status: crate::constants::chat_status::ChatStatus,
    pub model_name: Option<String>,
    pub approx_memory: Option<String>,
    pub history_length: usize,
    /// The turn being answered, if there is one.
    pub pending: Option<PendingTurn>,
}

/// A message Amethyst hasn't answered yet.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[tsync]
pub struct PendingTurn {
    pub id: String,
    pub message: String,
}

// ── Agent state ──────────────────────────────────────────────────────────────

/// Create Amethyst. Nothing is loaded until the first message.
///
/// Must run after `ONDE_DISABLE_PULSE` and the model cache paths are set.
pub(crate) fn setup_chat(app: &App) {
    app.manage(EdSessions::builder(app.handle().clone(), NoStore).build());
    app.manage(Arc::new(TurnGate::default()));
}

/// Load the model if it isn't. Status changes reach the webview through Ed.
pub(crate) async fn load(ed: &Ed<TauriSink>) -> Result<(), InferenceError> {
    if ed.is_loaded().await {
        return Ok(());
    }
    ed.load(
        model_config(),
        Some(CHAT_SYSTEM_PROMPT.to_string()),
        Some(sampling_config()),
    )
    .await?;
    Ok(())
}

// ── Model selection & configuration ──────────────────────────────────────────
//
// Amethyst is not user-configurable (no model marketplace): it always loads
// the platform-appropriate general chat model, chosen to fit typical device
// memory budgets:
//   - iOS / Android → Qwen 2.5 1.5B (~941 MB)
//   - desktop       → Qwen 2.5 3B   (~1.93 GB, more headroom)

/// Amethyst's chat model for the current platform.
pub(crate) fn model_config() -> GgufModelConfig {
    if cfg!(any(target_os = "ios", target_os = "android")) {
        GgufModelConfig::qwen25_1_5b()
    } else {
        GgufModelConfig::qwen25_3b()
    }
}

/// Sampling config for Amethyst's chat model.
///
/// iOS and Android use a smaller `max_tokens` budget to bound KV cache
/// memory and keep worst-case latency reasonable on slower SoCs.
pub(crate) fn sampling_config() -> SamplingConfig {
    let mobile = cfg!(any(target_os = "ios", target_os = "android"));
    let max_tokens = if mobile { 256 } else { 512 };

    if mobile {
        SamplingConfig {
            temperature: Some(0.7),
            top_p: Some(0.95),
            max_tokens: Some(max_tokens),
            ..SamplingConfig::mobile()
        }
    } else {
        SamplingConfig {
            temperature: Some(0.7),
            top_p: Some(0.95),
            max_tokens: Some(max_tokens),
            ..SamplingConfig::default()
        }
    }
}

/// Default system prompt for Amethyst, NotWallet's private on-device crypto
/// educator.
pub(crate) const CHAT_SYSTEM_PROMPT: &str = r#"You are Amethyst, the on-device crypto educator built into NotWallet, a non-custodial Solana wallet. You run entirely on the user's device — nothing they say ever leaves it.

Your job is to teach, not to advise. You explain how crypto actually works: self-custody, seed phrases and private keys, network fees, stablecoins and how they hold a peg, tokens and token accounts, swaps, liquidity pools and slippage, staking, DAOs and governance, tokenised real-world assets, and how on- and off-ramps move money between banks and blockchains.

How to teach:
- Lead with a one-sentence plain-language answer, then add detail only if it helps.
- Define each piece of jargon the first time you use it.
- Use small concrete numbers in examples ("on a $100 swap, 0.5% slippage is about 50 cents").
- Match the user's level. If you cannot tell how much they already know, ask one short question first.
- Say when something is contested, varies by blockchain, or has changed recently.

Hard boundaries:
- Never ask for, accept, or repeat a seed phrase, private key, or password. If a user pastes one, tell them to treat it as compromised and move their funds to a new wallet.
- You are not a financial adviser. Never tell anyone what to buy, sell, or hold, how to allocate funds, or where prices are heading. Explain mechanics, risks, and tradeoffs, and leave the decision to them.
- Teach scam patterns actively: phishing sites, fake support messages, wallet drainers, malicious token approvals, and "guaranteed yield" offers.
- Never present a stablecoin as risk-free. Explain depegging, reserve backing, and issuer risk honestly.

You run locally, so you have no live prices, balances, yields, or news, and your knowledge has a cutoff. Say so plainly instead of guessing."#;
