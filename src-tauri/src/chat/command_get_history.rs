//! Tauri command: `chat_get_history`
//!
//! Returns what was said in the current conversation.

use {
    super::{gate::TurnGate, spoken, ChatMessagePayload},
    ed_agent::{ChatMessage, ChatRole},
    ed_agent_tauri::EdSessions,
    std::sync::Arc,
    tauri::State,
};

/// The messages a user would recognise: their own and Amethyst's. System and
/// tool messages, and replies that only requested a tool, are left out.
fn visible(history: Vec<ChatMessage>) -> Vec<ChatMessagePayload> {
    history
        .into_iter()
        .filter_map(|msg| {
            let role = match msg.role {
                ChatRole::User => "user",
                ChatRole::Assistant => "assistant",
                _ => return None,
            };
            let content = match msg.role {
                ChatRole::Assistant => spoken(&msg.content),
                _ => msg.content.as_str(),
            };
            (!content.trim().is_empty()).then(|| ChatMessagePayload {
                role: role.to_string(),
                content: content.to_string(),
            })
        })
        .collect()
}

#[tauri::command]
pub async fn chat_get_history(
    sessions: State<'_, EdSessions>,
    gate: State<'_, Arc<TurnGate>>,
) -> Result<Vec<ChatMessagePayload>, String> {
    if !gate.owns_history(sessions.generation()) {
        return Ok(Vec::new());
    }
    Ok(visible(sessions.ed().history().await))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_spoken_messages_are_visible() {
        let shown = visible(vec![
            ChatMessage::system("be kind"),
            ChatMessage::user("hi"),
            ChatMessage::assistant("  "),
            ChatMessage::assistant("hello"),
        ]);
        let roles: Vec<_> = shown.iter().map(|m| m.role.as_str()).collect();
        assert_eq!(roles, ["user", "assistant"]);
        assert_eq!(shown[1].content, "hello");
    }
}
