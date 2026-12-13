//! Tauri command: `chat_get_status`
//!
//! Returns the current status of Amethyst's chat model and conversation.

use {
    super::{gate::TurnGate, ChatStatusResponse},
    crate::constants::chat_status::ChatStatus,
    ed_agent::EngineStatus,
    ed_agent_tauri::EdSessions,
    std::sync::Arc,
    tauri::State,
};

/// Get the current status of the chat model and conversation.
#[tauri::command]
pub async fn chat_get_status(
    sessions: State<'_, EdSessions>,
    gate: State<'_, Arc<TurnGate>>,
) -> Result<ChatStatusResponse, String> {
    let info = sessions.ed().info().await;
    let status = match info.status {
        EngineStatus::Ready | EngineStatus::Generating => ChatStatus::Ready,
        EngineStatus::Unloaded => ChatStatus::Unloaded,
        EngineStatus::Loading => ChatStatus::Loading,
        EngineStatus::Error => ChatStatus::Error,
    };
    Ok(ChatStatusResponse {
        status,
        model_name: info.model_name,
        approx_memory: info.approx_memory,
        history_length: info.history_length as usize,
        pending: gate.pending(sessions.generation()),
    })
}
