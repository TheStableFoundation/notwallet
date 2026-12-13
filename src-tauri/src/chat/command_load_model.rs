//! Tauri command `chat_load_model`: loads Amethyst's on-device chat model.
//!
//! The only network access is the one-time HuggingFace download of the model
//! weights into the shared App Group cache.

use {
    super::{gate::TurnGate, load},
    ed_agent_tauri::EdSessions,
    std::sync::Arc,
    tauri::State,
};

/// Load the platform's chat model into memory, unless it already is.
#[tauri::command]
pub async fn chat_load_model(
    sessions: State<'_, EdSessions>,
    gate: State<'_, Arc<TurnGate>>,
) -> Result<(), String> {
    // A turn loads the model too; don't do it twice at once.
    let _turn = gate.enter().await;
    load(sessions.ed()).await.map_err(|e| e.to_string())
}
