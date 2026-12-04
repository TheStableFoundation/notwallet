//! Tauri command: `chat_clear_history`
//!
//! Starts a new conversation and keeps the model loaded in memory.

use {ed_agent_tauri::EdSessions, log::info, tauri::State};

/// Clear the conversation. A turn still running is fenced off: its reply is
/// neither emitted nor kept.
#[tauri::command]
pub async fn chat_clear_history(sessions: State<'_, EdSessions>) -> Result<(), String> {
    sessions.reset().await;
    info!("Chat history cleared.");
    Ok(())
}
