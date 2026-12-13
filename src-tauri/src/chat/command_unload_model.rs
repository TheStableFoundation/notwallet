//! Tauri command `chat_unload_model`: frees Amethyst's model from memory.

use {ed_agent_tauri::EdSessions, tauri::State};

/// Unload the chat model from memory. The conversation goes with it.
#[tauri::command]
pub async fn chat_unload_model(sessions: State<'_, EdSessions>) -> Result<(), String> {
    sessions.reset().await;
    sessions.ed().unload().await;
    Ok(())
}
