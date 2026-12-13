//! Tauri command: `chat_cancel`

use {super::gate::TurnGate, ed_agent_tauri::EdSessions, std::sync::Arc, tauri::State};

/// Stop the turn in progress and forget it.
///
/// Ed notices between pieces of text and around tool calls. A generation it
/// cannot interrupt finishes in the background and is dropped.
#[tauri::command]
pub async fn chat_cancel(
    sessions: State<'_, EdSessions>,
    gate: State<'_, Arc<TurnGate>>,
) -> Result<(), String> {
    gate.stop();
    sessions.ed().cancel();
    Ok(())
}
