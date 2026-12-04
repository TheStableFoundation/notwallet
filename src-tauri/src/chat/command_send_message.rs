//! Tauri command: `chat_send_message`
//!
//! Hands a message to Amethyst and returns at once. The answer arrives as
//! `chat_text_delta` events and a final `chat_reply`, both carrying `id`.
//!
//! On Android the webview can collect the callback of a long-pending invoke,
//! and loading plus inference takes tens of seconds, so nothing waits on one.

use {
    super::{gate::TurnGate, load, spoken, PendingTurn, SESSION},
    ed_agent::{AgentError, AgentReply, Ed},
    ed_agent_tauri::{EdSessions, TauriSink},
    log::info,
    std::sync::Arc,
    tauri::State,
};

#[tauri::command]
pub async fn chat_send_message(
    sessions: State<'_, EdSessions>,
    gate: State<'_, Arc<TurnGate>>,
    id: String,
    message: String,
) -> Result<(), String> {
    let turns = sessions.inner().clone();
    let gate = gate.inner().clone();
    let generation = turns.generation();
    let stops = gate.stops();

    gate.begin(
        generation,
        PendingTurn {
            id: id.clone(),
            message: message.clone(),
        },
    );

    let turn_id = id.clone();
    sessions
        .submit_with(SESSION, &id, move |ed| async move {
            let result = run(&turns, &gate, &ed, generation, stops, message).await;
            gate.end(&turn_id);
            result
        })
        .await;
    Ok(())
}

async fn run(
    sessions: &EdSessions,
    gate: &TurnGate,
    ed: &Ed<TauriSink>,
    generation: u64,
    stops: u64,
    message: String,
) -> Result<AgentReply, AgentError> {
    let _turn = gate.enter().await;
    let stopped = || gate.stops() != stops;
    let abandoned = || !sessions.is_current(generation) || stopped();
    if abandoned() {
        return Err(AgentError::Cancelled);
    }

    load(ed).await.map_err(|e| AgentError::Inference {
        reason: e.to_string(),
    })?;
    if abandoned() {
        return Err(AgentError::Cancelled);
    }
    if gate.claim(generation) {
        ed.clear_history().await;
    }

    let before = ed.history().await;
    info!(
        "Chat turn START history_turns={} message_len={}",
        before.len(),
        message.len()
    );
    let result = ed.run(message).await;

    if stopped() {
        // The conversation goes on without it.
        ed.restore_history(before).await;
        return Err(AgentError::Cancelled);
    }
    let reply = result?;
    let text = spoken(&reply.text).to_string();
    if text.is_empty() {
        return Err(AgentError::EmptyReply);
    }
    Ok(AgentReply { text, ..reply })
}
